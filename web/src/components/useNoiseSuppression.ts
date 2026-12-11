// Neural noise removal for your microphone. Two engines, both running on your device:
// - Standard: RNNoise (WebAssembly AudioWorklet), self-hosted, ~100 KB, loads when switched on.
// - Enhanced: DeepFilterNet3 via longpipe (suggested by @sb2702 in #16). Higher quality; its model
//   files download from longpipe's CDN unless VITE_LONGPIPE_WEIGHTS_URL points at your own copy.
//   Falls back to RNNoise automatically where WebAssembly SIMD is missing. Audio never leaves the device.
import { useCallback, useEffect, useState } from 'react';
import { useLocalParticipant } from '@livekit/components-react';
import { AudioProcessorOptions, LocalAudioTrack, ParticipantEvent, Track, TrackProcessor } from 'livekit-client';
import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';
import { prefs } from '../lib';

export const noiseSuppressionSupported = () =>
  typeof AudioWorkletNode !== 'undefined' && typeof WebAssembly !== 'undefined' && typeof AudioContext !== 'undefined';

let wasmPromise: Promise<ArrayBuffer> | null = null;

/** A LiveKit audio processor: mic → RNNoise → processed track that gets published instead. */
export function createNoiseProcessor(): TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
  // RNNoise assumes 48 kHz, so we use our own context at that rate rather than the room's.
  let ctx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let node: (AudioWorkletNode & { destroy(): void }) | null = null;

  const processor: TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> = {
    name: 'openhuddle-rnnoise',
    async init({ track }) {
      const mod = await import('@sapphi-red/web-noise-suppressor');
      wasmPromise ??= mod.loadRnnoise({ url: rnnoiseWasmUrl, simdUrl: rnnoiseSimdWasmUrl });
      const wasmBinary = await wasmPromise;
      ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
      await ctx.audioWorklet.addModule(rnnoiseWorkletUrl);
      source = ctx.createMediaStreamSource(new MediaStream([track]));
      node = new mod.RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary });
      const dest = ctx.createMediaStreamDestination();
      source.connect(node).connect(dest);
      processor.processedTrack = dest.stream.getAudioTracks()[0];
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    },
    async restart(opts) {
      await processor.destroy();
      await processor.init(opts);
    },
    async destroy() {
      source?.disconnect();
      node?.disconnect();
      node?.destroy();
      processor.processedTrack?.stop();
      processor.processedTrack = undefined;
      await ctx?.close().catch(() => {});
      ctx = source = node = null;
    },
  };
  return processor;
}

/** Enhanced engine: longpipe's AudioDenoiser (DeepFilterNet3, RNNoise fallback) as a LiveKit processor. */
export function createDeepFilterProcessor(onError?: (msg: string) => void): TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
  let denoiser: { outputTrack: MediaStreamTrack; ready: Promise<boolean>; destroy(): void } | null = null;
  const processor: TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> = {
    name: 'openhuddle-dfn',
    async init({ track }) {
      const { AudioDenoiser } = await import('longpipe/audio');
      const weightsBaseUrl = (import.meta.env.VITE_LONGPIPE_WEIGHTS_URL as string | undefined) || undefined;
      denoiser = new AudioDenoiser(track, { model: 'auto', weightsBaseUrl, onError: (m: string) => onError?.(m) });
      // Wait until the model is live, so the track we hand LiveKit is the denoised one.
      if (!(await denoiser.ready)) {
        denoiser.destroy();
        denoiser = null;
        throw new Error("The enhanced noise model couldn't load.");
      }
      processor.processedTrack = denoiser.outputTrack;
    },
    async restart(opts) {
      await processor.destroy();
      await processor.init(opts);
    },
    async destroy() {
      denoiser?.destroy();
      denoiser = null;
      processor.processedTrack = undefined;
    },
  };
  return processor;
}

export type NoiseMode = 'off' | 'standard' | 'enhanced';
const PROCESSOR_FOR: Record<Exclude<NoiseMode, 'off'>, string> = { standard: 'openhuddle-rnnoise', enhanced: 'openhuddle-dfn' };
const currentMode = (t?: LocalAudioTrack): NoiseMode => {
  const n = t?.getProcessor()?.name;
  return n === PROCESSOR_FOR.enhanced ? 'enhanced' : n === PROCESSOR_FOR.standard ? 'standard' : 'off';
};
function readMode(): NoiseMode {
  const v = prefs.get('noise');
  if (v === 'off' || v === 'enhanced' || v === 'standard') return v;
  return 'standard'; // default (and older 'on')
}

export function useNoiseSuppression() {
  const { localParticipant } = useLocalParticipant();
  // Standard by default where supported: light (a few % of one core), self-hosted, helps everyone in the call.
  const [mode, setMode] = useState<NoiseMode>(() => (noiseSuppressionSupported() ? readMode() : 'off'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const micTrack = useCallback(
    () => localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack as LocalAudioTrack | undefined,
    [localParticipant],
  );

  const apply = useCallback(
    async (next: NoiseMode) => {
      const track = micTrack();
      if (!track) return; // mic off: applied when it comes on
      if (currentMode(track) === next) return;
      if (next === 'off') return track.stopProcessor();
      if (track.getProcessor()) await track.stopProcessor();
      await track.setProcessor(next === 'enhanced' ? createDeepFilterProcessor() : createNoiseProcessor());
    },
    [micTrack],
  );

  const choose = useCallback(
    async (next: NoiseMode) => {
      setBusy(true);
      setError('');
      try {
        await apply(next);
        setMode(next);
        prefs.set('noise', next);
      } catch (e) {
        // Enhanced failed (offline CDN, no SIMD + no fallback…): keep the mic clean with Standard.
        if (next === 'enhanced') {
          await apply('standard').catch(() => {});
          setMode('standard');
          setError(`${(e as Error).message} Using Standard instead.`);
        } else {
          setError((e as Error).message || "Couldn't change noise removal.");
        }
      } finally {
        setBusy(false);
      }
    },
    [apply],
  );

  // (Re)apply whenever the mic is published or unmuted, e.g. after switching it back on.
  useEffect(() => {
    if (mode === 'off') return;
    const re = () => {
      if (currentMode(micTrack()) !== mode) {
        apply(mode).catch(() => {
          if (mode === 'enhanced') {
            setMode('standard');
            apply('standard').catch(() => {});
          } else {
            // Leave the plain mic working if the browser can't run the filter.
            setMode('off');
            setError('Noise removal is not available in this browser.');
          }
        });
      }
    };
    re();
    localParticipant.on(ParticipantEvent.LocalTrackPublished, re);
    localParticipant.on(ParticipantEvent.TrackUnmuted, re);
    return () => {
      localParticipant.off(ParticipantEvent.LocalTrackPublished, re);
      localParticipant.off(ParticipantEvent.TrackUnmuted, re);
    };
  }, [mode, apply, micTrack, localParticipant]);

  return {
    mode,
    choose,
    // Older callers: on/off.
    enabled: mode !== 'off',
    toggle: (on: boolean) => choose(on ? 'standard' : 'off'),
    busy,
    error,
    supported: noiseSuppressionSupported(),
  };
}
