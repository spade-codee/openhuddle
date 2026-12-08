// Background blur for your camera. The ML model (MediaPipe selfie segmenter) is loaded on first use
// from jsDelivr / Google's model CDN, so nothing heavy ships unless someone turns blur on.
import { useCallback, useEffect, useState } from 'react';
import { useLocalParticipant } from '@livekit/components-react';
import { LocalVideoTrack, ParticipantEvent, Track } from 'livekit-client';
import { prefs } from '../lib';

type Mod = typeof import('@livekit/track-processors');
let modPromise: Promise<Mod> | null = null;
const loadMod = () => (modPromise ??= import('@livekit/track-processors'));

export function blurSupported() {
  // Cheap check first; the module itself does the precise one.
  return typeof OffscreenCanvas !== 'undefined' || typeof HTMLCanvasElement !== 'undefined';
}

export function useBackgroundBlur() {
  const { localParticipant } = useLocalParticipant();
  const [enabled, setEnabled] = useState(prefs.get('blur') === 'on');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const camTrack = useCallback(
    () => localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack as LocalVideoTrack | undefined,
    [localParticipant],
  );

  const apply = useCallback(
    async (on: boolean) => {
      const track = camTrack();
      if (!track) return; // camera off: applied when it comes on
      const mod = await loadMod();
      if (on) {
        if (!mod.supportsBackgroundProcessors()) throw new Error("This browser can't blur backgrounds.");
        if (!track.getProcessor()) await track.setProcessor(mod.BackgroundBlur(12));
      } else if (track.getProcessor()) {
        await track.stopProcessor();
      }
    },
    [camTrack],
  );

  const toggle = useCallback(
    async (on: boolean) => {
      setBusy(true);
      setError('');
      try {
        await apply(on);
        setEnabled(on);
        prefs.set('blur', on ? 'on' : 'off');
      } catch (e) {
        setError((e as Error).message || "Couldn't turn on blur.");
      } finally {
        setBusy(false);
      }
    },
    [apply],
  );

  // Re-apply when the camera is (re)published, e.g. after switching it back on.
  useEffect(() => {
    if (!enabled) return;
    const re = () => apply(true).catch(() => {});
    re();
    localParticipant.on(ParticipantEvent.LocalTrackPublished, re);
    localParticipant.on(ParticipantEvent.TrackUnmuted, re);
    return () => {
      localParticipant.off(ParticipantEvent.LocalTrackPublished, re);
      localParticipant.off(ParticipantEvent.TrackUnmuted, re);
    };
  }, [enabled, apply, localParticipant]);

  return { enabled, busy, error, toggle };
}
