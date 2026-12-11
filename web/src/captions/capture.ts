// Taps a microphone track and hands raw samples to a callback, off the audio thread.
// Runs at the context's native rate (Firefox can't mix sample rates); the segmenter resamples.
const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(4096); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) { this.port.postMessage(this.buf); this.buf = new Float32Array(4096); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('openhuddle-tap', Tap);
`;

export type Capture = { rate: number; stop(): void };

export async function captureTrack(track: MediaStreamTrack, onSamples: (s: Float32Array, rate: number) => void): Promise<Capture> {
  const ctx = new AudioContext();
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const src = ctx.createMediaStreamSource(new MediaStream([track]));
  const tap = new AudioWorkletNode(ctx, 'openhuddle-tap', { numberOfInputs: 1, numberOfOutputs: 0 });
  tap.port.onmessage = (e: MessageEvent<Float32Array>) => onSamples(e.data, ctx.sampleRate);
  src.connect(tap);
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  return {
    rate: ctx.sampleRate,
    stop() {
      tap.port.onmessage = null;
      src.disconnect();
      tap.disconnect();
      ctx.close().catch(() => {});
    },
  };
}
