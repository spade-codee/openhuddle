// Main-thread side of the speech worker: one shared worker, promise-based, drops stale partials.
import type { WorkerIn, WorkerOut } from './whisper.worker';

export type TranscriberStatus = { state: 'idle' | 'loading' | 'ready' | 'error'; pct?: number; message?: string };

export interface Transcriber {
  load(onStatus: (s: TranscriberStatus) => void): void;
  /** Resolves with the text, or null if skipped because the worker was busy (partials only). */
  transcribe(audio: Float32Array, opts?: { droppable?: boolean }): Promise<string | null>;
}

class WorkerTranscriber implements Transcriber {
  private worker: Worker | null = null;
  private nextId = 1;
  private waiting = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();
  private listeners = new Set<(s: TranscriberStatus) => void>();
  private status: TranscriberStatus = { state: 'idle' };

  private ensure() {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<WorkerOut>) => {
      const m = ev.data;
      if (m.type === 'progress') this.set({ state: 'loading', pct: m.pct });
      else if (m.type === 'ready') this.set({ state: 'ready' });
      else if (m.type === 'result') {
        this.waiting.get(m.id)?.resolve(m.text);
        this.waiting.delete(m.id);
      } else if (m.type === 'error') {
        if (m.id != null) {
          this.waiting.get(m.id)?.reject(new Error(m.message));
          this.waiting.delete(m.id);
        } else this.set({ state: 'error', message: m.message });
      }
    };
    w.onerror = (e) => this.set({ state: 'error', message: e.message || 'The speech worker crashed.' });
    this.worker = w;
    return w;
  }

  private set(s: TranscriberStatus) {
    this.status = s;
    this.listeners.forEach((l) => l(s));
  }

  load(onStatus: (s: TranscriberStatus) => void) {
    this.listeners.add(onStatus);
    onStatus(this.status);
    if (this.status.state === 'idle' || this.status.state === 'error') {
      this.set({ state: 'loading', pct: 0 });
      this.ensure().postMessage({ type: 'load' } satisfies WorkerIn);
    }
  }

  transcribe(audio: Float32Array, opts?: { droppable?: boolean }) {
    if (opts?.droppable && this.waiting.size > 0) return Promise.resolve(null);
    const id = this.nextId++;
    return new Promise<string | null>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.ensure().postMessage({ type: 'run', id, audio } satisfies WorkerIn, [audio.buffer]);
    });
  }
}

let shared: Transcriber | null = null;
export function getTranscriber(): Transcriber {
  // Test seam: e2e/harness pages can provide a stand-in instead of downloading Whisper.
  const injected = (globalThis as { __openhuddleTranscriber?: Transcriber }).__openhuddleTranscriber;
  if (injected) return injected;
  return (shared ??= new WorkerTranscriber());
}
