import { describe, expect, it } from 'vitest';
import { cleanCaption, Downsampler, formatTranscript, rms, Segmenter, TARGET_RATE, type Segment } from '../src/captions/segmenter';

const RATE = 48000;
const tone = (ms: number, amp = 0.2, rate = RATE) =>
  Float32Array.from({ length: Math.round((rate * ms) / 1000) }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / rate));
const quiet = (ms: number, amp = 0.001, rate = RATE) =>
  Float32Array.from({ length: Math.round((rate * ms) / 1000) }, () => (Math.random() * 2 - 1) * amp);

/** Feed audio in 128-sample chunks, like an AudioWorklet does. */
function feed(seg: Segmenter, ...parts: Float32Array[]): Segment[] {
  const out: Segment[] = [];
  for (const p of parts) for (let i = 0; i < p.length; i += 128) out.push(...seg.push(p.subarray(i, i + 128)));
  return out;
}
const secs = (s: Segment) => s.audio.length / TARGET_RATE;

describe('Downsampler', () => {
  it('turns 48 kHz into 16 kHz across chunk boundaries', () => {
    const d = new Downsampler(48000);
    let n = 0;
    for (let i = 0; i < 100; i++) n += d.process(new Float32Array(128)).length;
    expect(Math.abs(n - (100 * 128) / 3)).toBeLessThanOrEqual(1);
  });
  it('handles 44.1 kHz and keeps the signal level', () => {
    const out = new Downsampler(44100).process(tone(1000, 0.5, 44100));
    expect(Math.abs(out.length - 16000)).toBeLessThanOrEqual(1);
    expect(rms(out)).toBeGreaterThan(0.3);
  });
  it('passes 16 kHz straight through', () => {
    expect(new Downsampler(16000).process(new Float32Array(10)).length).toBe(10);
  });
});

describe('Segmenter', () => {
  it('emits nothing for silence', () => {
    expect(feed(new Segmenter({ inputRate: RATE }), quiet(3000))).toEqual([]);
  });

  it('emits one final per utterance, split on pauses', () => {
    const segs = feed(new Segmenter({ inputRate: RATE }), quiet(500), tone(1200), quiet(1000), tone(800), quiet(1000));
    const finals = segs.filter((s) => s.kind === 'final');
    expect(finals.map((s) => s.seq)).toEqual([1, 2]);
    expect(secs(finals[0])).toBeGreaterThan(1.2); // includes the lead-in, so onsets aren't clipped
    expect(secs(finals[0])).toBeLessThan(2.0); // most trailing silence trimmed
  });

  it('sends partials while someone keeps talking', () => {
    const segs = feed(new Segmenter({ inputRate: RATE, partialEveryMs: 1000 }), quiet(300), tone(3500), quiet(1000));
    const partials = segs.filter((s) => s.kind === 'partial');
    expect(partials.length).toBeGreaterThanOrEqual(2);
    expect(partials.every((p) => p.seq === 1)).toBe(true);
    expect(secs(partials[1])).toBeGreaterThan(secs(partials[0])); // each partial covers everything so far
    expect(segs.at(-1)!.kind).toBe('final');
    // No partial is wasted on the pause after they stop.
    expect(Math.max(...partials.map(secs))).toBeLessThan(secs(segs.at(-1)!) + 0.1);
  });

  it('cuts very long speech at maxSegmentMs', () => {
    const segs = feed(new Segmenter({ inputRate: RATE, maxSegmentMs: 4000 }), tone(9000));
    const finals = segs.filter((s) => s.kind === 'final');
    expect(finals.length).toBe(2);
    finals.forEach((f) => expect(secs(f)).toBeLessThanOrEqual(4.1));
  });

  it('ignores clicks shorter than minSpeechMs', () => {
    expect(feed(new Segmenter({ inputRate: RATE }), quiet(500), tone(90), quiet(1500))).toEqual([]);
  });

  it('adapts to a steady hum that was there from the start', () => {
    const seg = new Segmenter({ inputRate: RATE });
    const hum = (ms: number) => quiet(ms, 0.04); // rms ≈ 0.023, above minRms
    feed(seg, hum(14000)); // may produce one junk segment while it learns the room
    expect(feed(seg, hum(5000))).toEqual([]); // after that, hum alone is silence
    const speech = tone(1200, 0.25).map((v, i) => v + (Math.random() * 2 - 1) * 0.04);
    const segs = feed(seg, speech, hum(1500));
    expect(segs.filter((s) => s.kind === 'final').length).toBe(1);
  });

  it("doesn't cut off a long, steady talker", () => {
    const segs = feed(new Segmenter({ inputRate: RATE }), tone(11000, 0.18), quiet(1000));
    const finals = segs.filter((s) => s.kind === 'final');
    expect(finals.length).toBe(1);
    expect(secs(finals[0])).toBeGreaterThan(10.5);
  });

  it('flush finishes an utterance that was cut off', () => {
    const seg = new Segmenter({ inputRate: RATE });
    feed(seg, tone(1000));
    const out = seg.flush();
    expect(out.length).toBe(1);
    expect(out[0].kind).toBe('final');
    expect(seg.flush()).toEqual([]);
  });
});

describe('cleanCaption', () => {
  it('drops what Whisper hallucinates in silence', () => {
    for (const t of ['[BLANK_AUDIO]', ' (music) ', '[Applause]', 'Thank you.', 'you', '...', '  ']) expect(cleanCaption(t)).toBe('');
  });
  it('keeps and tidies real speech', () => {
    expect(cleanCaption('  Thank you   all for coming. ')).toBe('Thank you all for coming.');
  });
});

describe('formatTranscript', () => {
  it('writes timestamped lines', () => {
    const at = Date.UTC(2026, 11, 11, 7, 5, 9);
    const txt = formatTranscript('abc-defg-hij', [{ name: 'Ada', text: 'Hello there.', at }], 0);
    expect(txt).toContain('abc-defg-hij · 2026-12-11');
    expect(txt).toContain('[07:05:09] Ada: Hello there.');
  });
});
