// Turns a live stream of microphone samples into speech segments for Whisper.
// Pure and synchronous so it can be unit-tested with synthetic audio.
//
// - Resamples whatever rate the mic runs at down to 16 kHz (what Whisper expects).
// - Energy-based voice activity detection with an adaptive noise floor.
// - While someone is talking, emits a "partial" every `partialEveryMs` (for live-updating captions),
//   and a "final" once they pause for `silenceMs`, or when a segment reaches `maxSegmentMs`.

export const TARGET_RATE = 16000;
const FRAME = 480; // 30 ms at 16 kHz

export type Segment = { kind: 'partial' | 'final'; seq: number; audio: Float32Array };

export type SegmenterOptions = {
  inputRate: number;
  silenceMs?: number;
  minSpeechMs?: number;
  maxSegmentMs?: number;
  partialEveryMs?: number;
  /** RMS below this is never speech, however quiet the room. */
  minRms?: number;
};

/** Average-and-pick downsampler that keeps fractional position between calls. */
export class Downsampler {
  private pos = 0;
  constructor(
    private readonly from: number,
    private readonly to = TARGET_RATE,
  ) {}
  process(input: Float32Array): Float32Array {
    if (this.from === this.to) return input.slice();
    const ratio = this.from / this.to;
    const out: number[] = [];
    let p = this.pos;
    while (p < input.length) {
      const start = Math.floor(p);
      const end = Math.min(input.length, Math.max(start + 1, Math.floor(p + ratio)));
      let sum = 0;
      for (let i = start; i < end; i++) sum += input[i];
      out.push(sum / (end - start));
      p += ratio;
    }
    this.pos = p - input.length;
    return Float32Array.from(out);
  }
}

export function rms(frame: Float32Array): number {
  let s = 0;
  for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
  return Math.sqrt(s / (frame.length || 1));
}

export class Segmenter {
  private readonly down: Downsampler;
  private readonly silenceFrames: number;
  private readonly minSpeechFrames: number;
  private readonly maxFrames: number;
  private readonly partialFrames: number;
  private readonly minRms: number;

  private pending = new Float32Array(0); // < 1 frame of leftover samples
  private frames: Float32Array[] = []; // current segment (incl. a little lead-in)
  private lead: Float32Array[] = []; // recent quiet frames, so word onsets aren't clipped
  private speaking = false;
  private speechFrames = 0;
  private quietRun = 0;
  private sincePartial = 0;
  private floor = 0.005;
  private seq = 0;

  constructor(opts: SegmenterOptions) {
    this.down = new Downsampler(opts.inputRate);
    const f = (ms: number) => Math.max(1, Math.round(ms / 30));
    this.silenceFrames = f(opts.silenceMs ?? 700);
    this.minSpeechFrames = f(opts.minSpeechMs ?? 300);
    this.maxFrames = f(opts.maxSegmentMs ?? 12000);
    this.partialFrames = f(opts.partialEveryMs ?? 1500);
    this.minRms = opts.minRms ?? 0.01;
  }

  /** Feed raw mic samples (at inputRate). Returns any segments that became ready. */
  push(input: Float32Array): Segment[] {
    const out: Segment[] = [];
    const data = concat(this.pending, this.down.process(input));
    let i = 0;
    for (; i + FRAME <= data.length; i += FRAME) this.frame(data.subarray(i, i + FRAME), out);
    this.pending = data.slice(i);
    return out;
  }

  /** End of stream (mic switched off): flush whatever was being said. */
  flush(): Segment[] {
    const out: Segment[] = [];
    if (this.speaking) this.finish(out);
    this.reset();
    return out;
  }

  private frame(frame: Float32Array, out: Segment[]) {
    const level = rms(frame);
    const loud = level > Math.max(this.minRms, this.floor * 3);
    // Track the room's background level: quickly between words, very slowly during speech, so a
    // fan or hum that was there from the start stops counting as speech after a few seconds.
    if (!this.speaking) this.floor = this.floor * 0.95 + level * 0.05;
    else if (level > this.floor) this.floor = this.floor * 0.9993 + level * 0.0007;
    if (!this.speaking) {
      this.lead.push(frame.slice());
      if (this.lead.length > 10) this.lead.shift();
      if (loud) {
        this.speaking = true;
        this.frames = this.lead;
        this.lead = [];
        this.speechFrames = 1;
        this.quietRun = 0;
        this.sincePartial = 0;
        this.seq++;
      }
      return;
    }
    this.frames.push(frame.slice());
    this.sincePartial++;
    if (loud) {
      this.speechFrames++;
      this.quietRun = 0;
    } else this.quietRun++;

    if (this.quietRun >= this.silenceFrames || this.frames.length >= this.maxFrames) {
      this.finish(out);
      this.reset();
    } else if (loud && this.sincePartial >= this.partialFrames && this.speechFrames >= this.minSpeechFrames) {
      // Only while they're still talking: during a pause the final is about to arrive anyway.
      this.sincePartial = 0;
      out.push({ kind: 'partial', seq: this.seq, audio: join(this.frames) });
    }
  }

  private finish(out: Segment[]) {
    if (this.speechFrames < this.minSpeechFrames) return; // a click or a cough
    // Trim most of the trailing silence; keep ~150 ms so the last word isn't cut.
    const keep = this.frames.length - Math.max(0, this.quietRun - 5);
    out.push({ kind: 'final', seq: this.seq, audio: join(this.frames.slice(0, keep)) });
  }

  private reset() {
    this.speaking = false;
    this.frames = [];
    this.speechFrames = 0;
    this.quietRun = 0;
    this.sincePartial = 0;
  }
}

function concat(a: Float32Array, b: Float32Array) {
  if (!a.length) return b;
  const out = new Float32Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
function join(frames: Float32Array[]) {
  const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
  let o = 0;
  for (const f of frames) {
    out.set(f, o);
    o += f.length;
  }
  return out;
}

// Whisper "hears" these in silence or noise. Never show them as captions.
const HALLUCINATIONS = [
  /^\s*[[(].*[\])]\s*$/, // [BLANK_AUDIO], (music), [Applause]…
  /^\s*(thank you|thanks for watching|thank you for watching|you|bye|\.+)[.!]?\s*$/i,
];
export function cleanCaption(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t || HALLUCINATIONS.some((re) => re.test(t))) return '';
  return t;
}

export type TranscriptLine = { name: string; text: string; at: number };
export function formatTranscript(room: string, lines: TranscriptLine[], tzOffsetMin = new Date().getTimezoneOffset()): string {
  const time = (ms: number) => new Date(ms - tzOffsetMin * 60000).toISOString().slice(11, 19);
  const day = lines.length ? new Date(lines[0].at - tzOffsetMin * 60000).toISOString().slice(0, 10) : '';
  const head = `OpenHuddle transcript · ${room}${day ? ` · ${day}` : ''}\n(Live captions, generated on each speaker's device. May contain mistakes.)\n\n`;
  return head + lines.map((l) => `[${time(l.at)}] ${l.name}: ${l.text}`).join('\n') + '\n';
}
