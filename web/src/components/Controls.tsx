// Bottom control bar: mic, camera, device settings, leave. Shortcuts: Ctrl/Cmd+D mic, Ctrl/Cmd+E camera.
import { useEffect, useState } from 'react';
import { useMediaDeviceSelect, useRoomContext, useTrackToggle } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { CamIcon, CamOffIcon, GearIcon, LeaveIcon, MicIcon, MicOffIcon } from './Icons';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl';

export default function Controls() {
  const room = useRoomContext();
  const mic = useTrackToggle({ source: Track.Source.Microphone });
  const cam = useTrackToggle({ source: Track.Source.Camera });
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState('');

  async function toggle(t: { toggle: () => Promise<unknown> }, what: string) {
    try {
      setError('');
      await t.toggle();
    } catch {
      setError(`Couldn't turn on your ${what}. Check browser permissions.`);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
      {error && <div className="toast">{error}</div>}
      {settings && <DeviceSettings onClose={() => setSettings(false)} />}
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
      <button className={`round ${settings ? 'active' : ''}`} onClick={() => setSettings((s) => !s)} title="Audio & video settings" aria-label="Audio and video settings">
        <GearIcon />
      </button>
      <button className="btn danger leave" onClick={() => room.disconnect()} aria-label="Leave meeting">
        <LeaveIcon /> Leave
      </button>
    </footer>
  );
}

function DeviceSettings({ onClose }: { onClose: () => void }) {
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
      {canPickSpeaker && <Picker label="Speaker" sel={speakers} />}
      <Picker label="Camera" sel={cams} />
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
