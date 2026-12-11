// Picture-in-picture: a small always-on-top window with whoever is speaking and the essential
// controls, so you can work in other apps during a call. Uses Document Picture-in-Picture where
// available (Chrome, Edge); elsewhere falls back to the browser's video picture-in-picture.
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useLocalParticipant, useRoomContext, useSpeakingParticipants, useTracks, VideoTrack, isTrackReference } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { colorFor, initials } from './lib';
import { CamIcon, CamOffIcon, LeaveIcon, MicIcon, MicOffIcon } from './components/Icons';

type DocPiP = { requestWindow(o: { width: number; height: number }): Promise<Window>; window: Window | null };
const docPip = () => (globalThis as { documentPictureInPicture?: DocPiP }).documentPictureInPicture;

export const pipSupported = () => !!docPip() || (typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled);

export function usePictureInPicture() {
  const [win, setWin] = useState<Window | null>(null);

  const close = useCallback(() => {
    win?.close();
    setWin(null);
  }, [win]);

  const open = useCallback(async () => {
    const api = docPip();
    if (!api) {
      // Fallback: float the biggest playing video in the stage.
      const videos = [...document.querySelectorAll<HTMLVideoElement>('.stage video')].filter((v) => v.readyState >= 2);
      const biggest = videos.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await biggest?.requestPictureInPicture();
      return;
    }
    if (win) return close();
    const w = await api.requestWindow({ width: 360, height: 260 });
    // Bring the app's styles along so the mini view looks like the app.
    for (const sheet of [...document.styleSheets]) {
      try {
        const css = [...sheet.cssRules].map((r) => r.cssText).join('\n');
        const style = w.document.createElement('style');
        style.textContent = css;
        w.document.head.appendChild(style);
      } catch {
        if (sheet.href) {
          const link = w.document.createElement('link');
          link.rel = 'stylesheet';
          link.href = sheet.href;
          w.document.head.appendChild(link);
        }
      }
    }
    w.document.documentElement.lang = document.documentElement.lang;
    w.document.body.className = 'pip-body';
    w.addEventListener('pagehide', () => setWin(null));
    setWin(w);
  }, [win, close]);

  // Closing the call closes the mini window too.
  useEffect(() => () => win?.close(), [win]);

  return { open, close, active: !!win, portal: win ? createPortal(<PipView onBack={close} />, win.document.body) : null };
}

function PipView({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const room = useRoomContext();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const speaking = useSpeakingParticipants();
  const cams = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }], { onlySubscribed: false });
  const shares = useTracks([Track.Source.ScreenShare]);
  const [sticky, setSticky] = useState<string | null>(null);
  const loudest = speaking.find((p) => !p.isLocal)?.identity;
  useEffect(() => {
    if (loudest) setSticky(loudest);
  }, [loudest]);

  // A screen share wins; then the last remote speaker; then anyone remote; then yourself.
  const share = shares.find((s) => !s.participant.isLocal);
  const cam =
    cams.find((c) => c.participant.identity === sticky) ?? cams.find((c) => !c.participant.isLocal) ?? cams.find((c) => c.participant.isLocal);
  const ref = share ?? cam;
  const p = ref?.participant;
  const name = p ? p.name || p.identity : '';
  const hasVideo = ref && isTrackReference(ref) && !ref.publication.isMuted;

  return (
    <div className="pip-view">
      <div className="pip-stage" onDoubleClick={onBack} title={t('pip.backTitle')}>
        {hasVideo ? (
          <VideoTrack trackRef={ref} style={{ objectFit: share ? 'contain' : 'cover' }} />
        ) : p ? (
          <div className="avatar" style={{ background: colorFor(p.identity) }}>
            {initials(name)}
          </div>
        ) : null}
        {p && <div className="nameplate"><span>{p.isLocal ? t('grid.nameYou', { name }) : share ? t('grid.theirScreen', { name }) : name}</span></div>}
      </div>
      <div className="pip-controls">
        <button className={`round ${isMicrophoneEnabled ? '' : 'off'}`} onClick={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)} aria-label={isMicrophoneEnabled ? t('controls.muteMic') : t('controls.unmuteMic')}>
          {isMicrophoneEnabled ? <MicIcon size={18} /> : <MicOffIcon size={18} />}
        </button>
        <button className={`round ${isCameraEnabled ? '' : 'off'}`} onClick={() => localParticipant.setCameraEnabled(!isCameraEnabled)} aria-label={isCameraEnabled ? t('controls.camOff') : t('controls.camOn')}>
          {isCameraEnabled ? <CamIcon size={18} /> : <CamOffIcon size={18} />}
        </button>
        <button className="btn ghost small" onClick={onBack}>
          {t('pip.back')}
        </button>
        <button className="round danger" onClick={() => room.disconnect()} aria-label={t('controls.leaveLabel')}>
          <LeaveIcon size={18} />
        </button>
      </div>
    </div>
  );
}
