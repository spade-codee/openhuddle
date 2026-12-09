// Neural noise removal for your microphone (RNNoise, compiled to WebAssembly, in an AudioWorklet).
// Runs entirely on your device. The ~100 KB wasm and the worklet load only when it's switched on.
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

const isOurs = (t?: LocalAudioTrack) => t?.getProcessor()?.name === 'openhuddle-rnnoise';

export function useNoiseSuppression() {
  const { localParticipant } = useLocalParticipant();
  // On by default where supported: it's light (a few % of one core) and helps everyone else in the call.
  const [enabled, setEnabled] = useState(prefs.get('noise') !== 'off' && noiseSuppressionSupported());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const micTrack = useCallback(
    () => localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack as LocalAudioTrack | undefined,
    [localParticipant],
  );

  const apply = useCallback(
    async (on: boolean) => {
      const track = micTrack();
      if (!track) return; // mic off: applied when it comes on
      if (on && !isOurs(track)) await track.setProcessor(createNoiseProcessor());
      if (!on && isOurs(track)) await track.stopProcessor();
    },
    [micTrack],
  );

  const toggle = useCallback(
    async (on: boolean) => {
      setBusy(true);
      setError('');
      try {
        await apply(on);
        setEnabled(on);
        prefs.set('noise', on ? 'on' : 'off');
      } catch (e) {
        setError((e as Error).message || "Couldn't change noise removal.");
      } finally {
        setBusy(false);
      }
    },
    [apply],
  );

  // (Re)apply whenever the mic is published or unmuted, e.g. after switching it back on.
  useEffect(() => {
    if (!enabled) return;
    const re = () => {
      if (!isOurs(micTrack())) {
        apply(true).catch(() => {
          // Leave the plain mic working if the browser can't run the filter.
          setEnabled(false);
          setError('Noise removal is not available in this browser.');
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
  }, [enabled, apply, micTrack, localParticipant]);

  return { enabled, busy, error, toggle, supported: noiseSuppressionSupported() };
}
