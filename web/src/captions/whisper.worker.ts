/// <reference lib="webworker" />
// Speech-to-text for live captions: Whisper (via transformers.js) in a Web Worker, so the call UI
// never stutters. Uses WebGPU where available, WebAssembly otherwise. Audio never leaves the device;
// only the model files are downloaded (from Hugging Face, or VITE_CAPTIONS_MODEL_HOST if you self-host).
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

export type WorkerIn = { type: 'load' } | { type: 'run'; id: number; audio: Float32Array };
export type WorkerOut =
  | { type: 'progress'; pct: number }
  | { type: 'ready'; device: 'webgpu' | 'wasm' }
  | { type: 'result'; id: number; text: string; ms: number }
  | { type: 'error'; id?: number; message: string };

const MODEL = (import.meta.env.VITE_CAPTIONS_MODEL as string | undefined) || 'onnx-community/whisper-tiny.en';
const HOST = import.meta.env.VITE_CAPTIONS_MODEL_HOST as string | undefined;

// Self-host the ONNX runtime: transformers.js points it at a public CDN by default, but the
// onnxruntime-web bundle already carries its loader and Vite ships its .wasm with the app.
const onnx = env.backends.onnx as { wasm?: { wasmPaths?: unknown } };
if (onnx.wasm) onnx.wasm.wasmPaths = undefined;
if (HOST) env.remoteHost = HOST.endsWith('/') ? HOST : `${HOST}/`;

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
const post = (m: WorkerOut) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

async function hasWebGPU() {
  try {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!(gpu && (await gpu.requestAdapter()));
  } catch {
    return false;
  }
}

function load() {
  asr ??= (async () => {
    const webgpu = await hasWebGPU();
    const files = new Map<string, number>();
    const p = await pipeline('automatic-speech-recognition', MODEL, {
      device: webgpu ? 'webgpu' : 'wasm',
      dtype: webgpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
      progress_callback: (e: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (e.status !== 'progress' || !e.file || !e.total) return;
        files.set(e.file, (e.loaded ?? 0) / e.total);
        const all = [...files.values()];
        post({ type: 'progress', pct: Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 100) });
      },
    });
    post({ type: 'ready', device: webgpu ? 'webgpu' : 'wasm' });
    return p as AutomaticSpeechRecognitionPipeline;
  })();
  asr.catch((e) => {
    asr = null;
    post({ type: 'error', message: `Couldn't load the speech model: ${(e as Error).message}` });
  });
  return asr;
}

self.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  if (msg.type === 'load') {
    load().catch(() => {});
    return;
  }
  try {
    const t0 = performance.now();
    const out = await (await load())(msg.audio);
    const text = Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text;
    post({ type: 'result', id: msg.id, text, ms: Math.round(performance.now() - t0) });
  } catch (e) {
    post({ type: 'error', id: msg.id, message: (e as Error).message });
  }
};
