// Bottom control bar: mic, camera, screen share, hand, reactions, chat, device settings, leave.
// Shortcuts: Ctrl/Cmd+D mic, Ctrl/Cmd+E camera, Alt+Y raise/lower hand.
import { useEffect, useState } from 'react';
import { useLocalParticipant, useMediaDeviceSelect, useParticipantAttribute, useRoomContext, useTrackToggle } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { BreakoutIcon, CaptionsIcon, PenIcon, PollIcon, CamIcon, CamOffIcon, ChatIcon, GearIcon, HandIcon, LeaveIcon, MicIcon, MicOffIcon, RecordIcon, ScreenIcon, SmileIcon } from './Icons';
import type { RecordingControls } from './useRecording';
import { apiCall } from '../lib';
import { useMeeting } from './MeetingContext';
import { REACTIONS } from './Reactions';
import { BACKGROUNDS, blurSupported, thumbUrl, useBackgroundBlur } from './useBackgroundBlur';
import { NoiseMode, useNoiseSuppression } from './useNoiseSuppression';
import type { useCaptions } from '../captions/useCaptions';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl';
// Phones and some browsers can't share their screen.
const canShareScreen = typeof navigator !== 'undefined' && !!navigator.mediaDevices && 'getDisplayMedia' in navigator.mediaDevices;

type Props = {
  chatOpen: boolean;
  unread: number;
  onToggleChat: () => void;
  onReact: (emoji: string) => void;
  recording: RecordingControls;
  /** host/co-host in the main room only */
  breakouts: { open: boolean; toggle: () => void } | null;
  polls: { open: boolean; unseen: number; toggle: () => void };
  whiteboard: { active: boolean; disabled: boolean; toggle: () => void };
  captions: ReturnType<typeof useCaptions>;
};

export default function Controls({ chatOpen, unread, onToggleChat, onReact, recording, breakouts, polls, whiteboard, captions }: Props) {
  const room = useRoomContext();
  const { token } = useMeeting();
  const { localParticipant } = useLocalParticipant();
  const handUp = !!useParticipantAttribute('hand', { participant: localParticipant });
  const [handBusy, setHandBusy] = useState(false);
  const [tray, setTray] = useState(false);
  // Lives here (always mounted) so blur is re-applied whenever the camera comes back on.
  const blur = useBackgroundBlur();
  // Also always mounted, so noise removal follows the mic through mute/unmute and device switches.
  const noise = useNoiseSuppression();
  const mic = useTrackToggle({ source: Track.Source.Microphone });
  const cam = useTrackToggle({ source: Track.Source.Camera });
  const screen = useTrackToggle({
    source: Track.Source.ScreenShare,
    captureOptions: { audio: true, selfBrowserSurface: 'exclude', surfaceSwitching: 'include' },
  });
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState('');

  async function toggle(t: { toggle: () => Promise<unknown> }, what: string) {
    try {
      setError('');
      await t.toggle();
    } catch (e) {
      // Closing the browser's screen picker without choosing is not an error worth showing.
      if ((e as Error)?.name === 'NotAllowedError' && what === 'screen') return;
      setError(`Couldn't turn on your ${what}. Check browser permissions.`);
    }
  }

  async function toggleHand() {
    if (handBusy) return;
    setHandBusy(true);
    setError('');
    try {
      await apiCall(token, 'me/hand', { raised: !handUp });
    } catch (e) {
      setError((e as Error).message || "Couldn't update your hand.");
    } finally {
      setHandBusy(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]');
      if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyY' && !typing) {
        e.preventDefault();
        toggleHand();
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      if (k === 'd') {
        e.preventDefault();
        toggle(mic, 'microphone');
      } else if (k === 'e') {
        e.preventDefault();
        toggle(cam, 'camera');
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  return (
    <footer className="controls">
      {(error || recording.error) && <div className="toast">{error || recording.error}</div>}
      {settings && <DeviceSettings onClose={() => setSettings(false)} blur={blur} noise={noise} captions={captions} />}
      <button
        className={`round ${mic.enabled ? '' : 'off'}`}
        onClick={() => toggle(mic, 'microphone')}
        disabled={mic.pending}
        title={`${mic.enabled ? 'Mute' : 'Unmute'} (${mod}+D)`}
        aria-pressed={!mic.enabled}
        aria-label={mic.enabled ? 'Mute microphone' : 'Unmute microphone'}
      >
        {mic.enabled ? <MicIcon /> : <MicOffIcon />}
      </button>
      <button
        className={`round ${cam.enabled ? '' : 'off'}`}
        onClick={() => toggle(cam, 'camera')}
        disabled={cam.pending}
        title={`${cam.enabled ? 'Stop video' : 'Start video'} (${mod}+E)`}
        aria-pressed={!cam.enabled}
        aria-label={cam.enabled ? 'Turn off camera' : 'Turn on camera'}
      >
        {cam.enabled ? <CamIcon /> : <CamOffIcon />}
      </button>
      {canShareScreen && (
        <button
          className={`round ${screen.enabled ? 'active' : ''}`}
          onClick={() => toggle(screen, 'screen')}
          disabled={screen.pending}
          title={screen.enabled ? 'Stop sharing' : 'Share screen'}
          aria-pressed={screen.enabled}
          aria-label={screen.enabled ? 'Stop sharing your screen' : 'Share your screen'}
        >
          <ScreenIcon />
        </button>
      )}
      <button
        className={`round ${handUp ? 'raised' : ''}`}
        onClick={toggleHand}
        disabled={handBusy}
        title={`${handUp ? 'Lower hand' : 'Raise hand'} (Alt+Y)`}
        aria-pressed={handUp}
        aria-label={handUp ? 'Lower your hand' : 'Raise your hand'}
      >
        <HandIcon />
      </button>
      <div className="tray-wrap">
        {tray && (
          <div className="reaction-tray" role="menu" aria-label="Send a reaction">
            {REACTIONS.map((e) => (
              <button key={e} role="menuitem" onClick={() => onReact(e)} aria-label={`React ${e}`}>
                {e}
              </button>
            ))}
          </div>
        )}
        <button className={`round ${tray ? 'active' : ''}`} onClick={() => setTray((t) => !t)} title="Reactions" aria-expanded={tray} aria-label="Reactions">
          <SmileIcon />
        </button>
      </div>
      <button
        className={`round ${chatOpen ? 'active' : ''}`}
        onClick={onToggleChat}
        title="Chat"
        aria-pressed={chatOpen}
        aria-label={unread ? `Chat, ${unread} unread` : 'Chat'}
      >
        <ChatIcon />
        {unread > 0 && <span className="badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {captions.supported && (
        <button
          className={`round ${captions.on ? 'active' : ''}`}
          onClick={captions.toggle}
          title={captions.on ? 'Turn off captions' : 'Turn on live captions'}
          aria-pressed={captions.on}
          aria-label={captions.on ? 'Turn off captions' : 'Turn on live captions'}
        >
          <CaptionsIcon />
          {!captions.on && captions.othersOn && captions.transcribing && <span className="dot" title="Your speech is being captioned for others" />}
        </button>
      )}
      <button
        className={`round ${whiteboard.active ? 'active' : ''}`}
        onClick={whiteboard.toggle}
        disabled={whiteboard.disabled}
        title={whiteboard.active ? 'Close whiteboard' : 'Open whiteboard'}
        aria-pressed={whiteboard.active}
        aria-label={whiteboard.active ? 'Close whiteboard' : 'Open whiteboard'}
      >
        <PenIcon />
      </button>
      <button
        className={`round ${polls.open ? 'active' : ''}`}
        onClick={polls.toggle}
        title="Polls"
        aria-pressed={polls.open}
        aria-label={polls.unseen ? `Polls, ${polls.unseen} new` : 'Polls'}
      >
        <PollIcon />
        {polls.unseen > 0 && <span className="badge">{polls.unseen}</span>}
      </button>
      {breakouts && (
        <button
          className={`round ${breakouts.open ? 'active' : ''}`}
          onClick={breakouts.toggle}
          title="Breakout rooms"
          aria-pressed={breakouts.open}
          aria-label="Breakout rooms"
        >
          <BreakoutIcon />
        </button>
      )}
      {recording.available && (
        <button
          className={`round ${recording.active ? 'recording' : ''}`}
          onClick={recording.toggle}
          disabled={recording.busy}
          title={recording.active ? 'Stop recording' : 'Record this meeting'}
          aria-pressed={recording.active}
          aria-label={recording.active ? 'Stop recording' : 'Start recording'}
        >
          <RecordIcon />
        </button>
      )}
      <button className={`round ${settings ? 'active' : ''}`} onClick={() => setSettings((s) => !s)} title="Audio & video settings" aria-label="Audio and video settings">
        <GearIcon />
      </button>
      <button className="btn danger leave" onClick={() => room.disconnect()} aria-label="Leave meeting">
        <LeaveIcon /> Leave
      </button>
    </footer>
  );
}

function DeviceSettings({
  onClose,
  blur,
  noise,
  captions,
}: {
  onClose: () => void;
  blur: ReturnType<typeof useBackgroundBlur>;
  noise: ReturnType<typeof useNoiseSuppression>;
  captions: ReturnType<typeof useCaptions>;
}) {
  const mics = useMediaDeviceSelect({ kind: 'audioinput' });
  const cams = useMediaDeviceSelect({ kind: 'videoinput' });
  const speakers = useMediaDeviceSelect({ kind: 'audiooutput' });
  // Choosing a speaker only works in Chromium-based browsers (and the desktop app).
  const canPickSpeaker = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

  return (
    <div className="settings-pop" role="dialog" aria-label="Audio and video settings">
      <div className="settings-head">
        <strong>Settings</strong>
        <button className="linkish" onClick={onClose}>
          Close
        </button>
      </div>
      <Picker label="Microphone" sel={mics} />
      {noise.supported && (
        <label className="device-select">
          <span>
            Noise removal <small className="muted">{noise.busy ? '· loading…' : '· runs on your device'}</small>
          </span>
          <select value={noise.mode} disabled={noise.busy} onChange={(e) => noise.choose(e.target.value as NoiseMode)}>
            <option value="off">Off</option>
            <option value="standard">Standard (RNNoise)</option>
            <option value="enhanced">Enhanced (DeepFilterNet3)</option>
          </select>
        </label>
      )}
      {noise.error && <p className="error">{noise.error}</p>}
      {canPickSpeaker && <Picker label="Speaker" sel={speakers} />}
      <Picker label="Camera" sel={cams} />
      {blurSupported() && (
        <div className="bg-picker">
          <span className="bg-title">
            Background <small className="muted">{blur.busy ? 'Loading…' : 'Runs on your device'}</small>
          </span>
          <div className="bg-options" role="radiogroup" aria-label="Background">
            <button
              role="radio"
              aria-checked={blur.effect === 'none'}
              className={`bg-opt text ${blur.effect === 'none' ? 'on' : ''}`}
              disabled={blur.busy}
              onClick={() => blur.choose('none')}
            >
              None
            </button>
            <button
              role="radio"
              aria-checked={blur.effect === 'blur'}
              className={`bg-opt text blur ${blur.effect === 'blur' ? 'on' : ''}`}
              disabled={blur.busy}
              onClick={() => blur.choose('blur')}
            >
              Blur
            </button>
            {BACKGROUNDS.map((bg) => (
              <button
                key={bg.id}
                role="radio"
                aria-checked={blur.effect === `image:${bg.id}`}
                aria-label={bg.label}
                title={bg.label}
                className={`bg-opt ${blur.effect === `image:${bg.id}` ? 'on' : ''}`}
                disabled={blur.busy}
                onClick={() => blur.choose(`image:${bg.id}`)}
                style={{ backgroundImage: `url(${thumbUrl(bg.id)})` }}
              />
            ))}
          </div>
        </div>
      )}
      {blur.error && <p className="error">{blur.error}</p>}
      {captions.supported && (
        <div className="settings-section">
          <label className="switch row-switch">
            <span className="switch-text">
              Caption my voice for others
              <small className="muted">When someone turns on captions · speech-to-text runs on your device</small>
            </span>
            <input type="checkbox" checked={captions.share} onChange={(e) => captions.setShare(e.target.checked)} />
            <span className="track" aria-hidden />
          </label>
          {captions.transcriptSize > 0 && (
            <button className="btn ghost small" onClick={captions.download}>
              Download transcript ({captions.transcriptSize} {captions.transcriptSize === 1 ? 'line' : 'lines'})
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Picker({ label, sel }: { label: string; sel: ReturnType<typeof useMediaDeviceSelect> }) {
  if (!sel.devices.length) return null;
  return (
    <label className="device-select">
      <span>{label}</span>
      <select value={sel.activeDeviceId} onChange={(e) => sel.setActiveMediaDevice(e.target.value)}>
        {sel.devices.map((d, i) => (
          <option key={d.deviceId || i} value={d.deviceId}>
            {d.label || `${label} ${i + 1}`}
          </option>
        ))}
      </select>
    </label>
  );
}
