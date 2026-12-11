// Camera background effects: none, blur, or a virtual background image.
// One processor is attached and switched between modes, so changing effect doesn't restart the camera.
// The ML model (MediaPipe selfie segmenter) loads on first use from jsDelivr / Google's model CDN,
// so nothing heavy ships unless someone turns an effect on.
import { useCallback, useEffect, useState } from 'react';
import { useLocalParticipant } from '@livekit/components-react';
import { LocalVideoTrack, ParticipantEvent, Track } from 'livekit-client';
import type { BackgroundProcessorWrapper } from '@livekit/track-processors';
import { prefs } from '../lib';
import i18n from '../i18n';

export type BackgroundEffect = 'none' | 'blur' | `image:${string}`;

/** Built-in backgrounds (files in web/public/backgrounds). Add your own there and list them here. */
export const BACKGROUNDS = [
  { id: 'calm-blue', label: 'Calm blue' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'bokeh', label: 'Lights' },
  { id: 'studio', label: 'Studio' },
] as const;

export const backgroundUrl = (id: string) => `/backgrounds/${id}.jpg`;
export const thumbUrl = (id: string) => `/backgrounds/${id}.thumb.jpg`;

type Mod = typeof import('@livekit/track-processors');
let modPromise: Promise<Mod> | null = null;
const loadMod = () => (modPromise ??= import('@livekit/track-processors'));

export function blurSupported() {
  // Cheap check first; the module itself does the precise one.
  return typeof OffscreenCanvas !== 'undefined' || typeof HTMLCanvasElement !== 'undefined';
}

function readPref(): BackgroundEffect {
  const v = prefs.get('background') || (prefs.get('blur') === 'on' ? 'blur' : 'none');
  if (v === 'blur' || v === 'none') return v;
  if (v.startsWith('image:') && BACKGROUNDS.some((b) => `image:${b.id}` === v)) return v as BackgroundEffect;
  return 'none';
}

function toSwitch(effect: BackgroundEffect) {
  if (effect === 'blur') return { mode: 'background-blur' as const, blurRadius: 12 };
  if (effect.startsWith('image:')) return { mode: 'virtual-background' as const, imagePath: backgroundUrl(effect.slice(6)) };
  return { mode: 'disabled' as const };
}

export function useBackgroundBlur() {
  const { localParticipant } = useLocalParticipant();
  const [effect, setEffect] = useState<BackgroundEffect>(readPref);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const camTrack = useCallback(
    () => localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack as LocalVideoTrack | undefined,
    [localParticipant],
  );

  const apply = useCallback(
    async (next: BackgroundEffect) => {
      const track = camTrack();
      if (!track) return; // camera off: applied when it comes on
      const current = track.getProcessor() as BackgroundProcessorWrapper | undefined;
      if (next === 'none') {
        if (current) await track.stopProcessor();
        return;
      }
      const mod = await loadMod();
      if (!mod.supportsBackgroundProcessors()) throw new Error(i18n.t('errors.noBackgrounds'));
      if (current && typeof current.switchTo === 'function') {
        await current.switchTo(toSwitch(next));
      } else {
        if (current) await track.stopProcessor();
        await track.setProcessor(mod.BackgroundProcessor(toSwitch(next)));
      }
    },
    [camTrack],
  );

  const choose = useCallback(
    async (next: BackgroundEffect) => {
      setBusy(true);
      setError('');
      try {
        await apply(next);
        setEffect(next);
        prefs.set('background', next);
      } catch (e) {
        setError((e as Error).message || i18n.t('errors.background'));
      } finally {
        setBusy(false);
      }
    },
    [apply],
  );

  // Re-apply when the camera is (re)published, e.g. after switching it back on.
  useEffect(() => {
    if (effect === 'none') return;
    const re = () => {
      const t = camTrack();
      if (t && !t.getProcessor()) apply(effect).catch(() => {});
    };
    re();
    localParticipant.on(ParticipantEvent.LocalTrackPublished, re);
    localParticipant.on(ParticipantEvent.TrackUnmuted, re);
    return () => {
      localParticipant.off(ParticipantEvent.LocalTrackPublished, re);
      localParticipant.off(ParticipantEvent.TrackUnmuted, re);
    };
  }, [effect, apply, camTrack, localParticipant]);

  // Kept for older callers: blur on/off.
  const enabled = effect !== 'none';
  const toggle = (on: boolean) => choose(on ? 'blur' : 'none');

  return { effect, choose, enabled, toggle, busy, error };
}
