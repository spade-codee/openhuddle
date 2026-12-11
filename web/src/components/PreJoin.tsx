// Pre-join screen: camera preview, mic level, device pickers and display name.
import { FormEvent, useEffect, useRef, useState } from 'react';
import { createLocalAudioTrack, createLocalVideoTrack, LocalAudioTrack, LocalVideoTrack, Room } from 'livekit-client';
import { JoinChoices, colorFor, desktopLink, inDesktopApp, initials, navigate, onDesktopOS, passcodeFromUrl, prefs } from '../lib';
import { CamIcon, CamOffIcon, Logo, MicIcon, MicOffIcon } from './Icons';

type Props = { room: string; onJoin: (c: JoinChoices) => void };

export default function PreJoin({ room, onJoin }: Props) {
  const [name, setName] = useState(prefs.get('name') || '');
  const [videoOn, setVideoOn] = useState(prefs.get('video') !== 'off');
  const [audioOn, setAudioOn] = useState(prefs.get('audio') !== 'off');
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoId, setVideoId] = useState<string | undefined>(prefs.get('videoDevice') || undefined);
  const [audioId, setAudioId] = useState<string | undefined>(prefs.get('audioDevice') || undefined);
  const [mediaError, setMediaError] = useState('');
  const [level, setLevel] = useState(0);
  const videoEl = useRef<HTMLVideoElement>(null);

  async function refreshDevices() {
    try {
      setVideoDevices(await Room.getLocalDevices('videoinput', false));
      setAudioDevices(await Room.getLocalDevices('audioinput', false));
    } catch {
      /* no devices / not permitted yet */
    }
  }

  // Camera preview
  useEffect(() => {
    if (!videoOn) return;
    let track: LocalVideoTrack | undefined;
    let cancelled = false;
    createLocalVideoTrack({ deviceId: videoId, resolution: { width: 1280, height: 720 } })
      .then((t) => {
        if (cancelled) return t.stop();
        track = t;
        if (videoEl.current) t.attach(videoEl.current);
        setMediaError('');
        refreshDevices();
      })
      .catch((e: Error) => {
        setMediaError(e.name === 'NotAllowedError' ? 'Camera permission was blocked. Allow it in your browser settings.' : 'Camera not available.');
        setVideoOn(false);
      });
    return () => {
      cancelled = true;
      track?.stop();
    };
  }, [videoOn, videoId]);

  // Mic level meter
  useEffect(() => {
    if (!audioOn) return setLevel(0);
    let track: LocalAudioTrack | undefined;
    let raf = 0;
    let ctx: AudioContext | undefined;
    let cancelled = false;
    createLocalAudioTrack({ deviceId: audioId, echoCancellation: true, noiseSuppression: true })
      .then((t) => {
        if (cancelled) return t.stop();
        track = t;
        refreshDevices();
        ctx = new AudioContext();
        const src = ctx.createMediaStreamSource(new MediaStream([t.mediaStreamTrack]));
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
          setLevel(Math.min(1, peak / 64));
          raf = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch((e: Error) => {
        setMediaError(e.name === 'NotAllowedError' ? 'Microphone permission was blocked. Allow it in your browser settings.' : 'Microphone not available.');
        setAudioOn(false);
      });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ctx?.close();
      track?.stop();
    };
  }, [audioOn, audioId]);

  useEffect(() => {
    refreshDevices();
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    prefs.set('name', n);
    prefs.set('video', videoOn ? 'on' : 'off');
    prefs.set('audio', audioOn ? 'on' : 'off');
    if (videoId) prefs.set('videoDevice', videoId);
    if (audioId) prefs.set('audioDevice', audioId);
    onJoin({ name: n, audioEnabled: audioOn, videoEnabled: videoOn, audioDeviceId: audioId, videoDeviceId: videoId });
  }

  return (
    <div className="prejoin">
      <header className="topbar">
        <button className="brand linkish" onClick={() => navigate('/')}>
          <Logo /> <span>OpenHuddle</span>
        </button>
      </header>
      <main className="prejoin-main">
        <section className="preview">
          <div className="preview-video">
            {videoOn ? (
              <video ref={videoEl} className="mirror" autoPlay playsInline muted />
            ) : (
              <div className="avatar big" style={{ background: colorFor(name || 'you') }}>
                {initials(name || 'You')}
              </div>
            )}
            <div className="preview-controls">
              <button
                type="button"
                className={`round ${audioOn ? '' : 'off'}`}
                onClick={() => setAudioOn((v) => !v)}
                aria-label={audioOn ? 'Turn off microphone' : 'Turn on microphone'}
              >
                {audioOn ? <MicIcon /> : <MicOffIcon />}
                {audioOn && <span className="level" style={{ transform: `scaleY(${0.15 + level * 0.85})` }} />}
              </button>
              <button
                type="button"
                className={`round ${videoOn ? '' : 'off'}`}
                onClick={() => setVideoOn((v) => !v)}
                aria-label={videoOn ? 'Turn off camera' : 'Turn on camera'}
              >
                {videoOn ? <CamIcon /> : <CamOffIcon />}
              </button>
            </div>
          </div>
          <div className="device-row">
            <DeviceSelect label="Microphone" devices={audioDevices} value={audioId} onChange={setAudioId} />
            <DeviceSelect label="Camera" devices={videoDevices} value={videoId} onChange={setVideoId} />
          </div>
          {mediaError && <p className="error">{mediaError}</p>}
        </section>

        <form className="join-panel" onSubmit={submit}>
          <h2>Ready to join?</h2>
          <p className="muted">
            Meeting <code>{room}</code>
          </p>
          <label className="field">
            <span>Your name</span>
            <input autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ada Lovelace" />
          </label>
          <button className="btn primary big" type="submit" disabled={!name.trim()}>
            Join now
          </button>
          {!inDesktopApp && onDesktopOS && (
            <a className="desktop-link" href={desktopLink(room, passcodeFromUrl() || prefs.get(`pwd:${room}`))}>
              Open in the desktop app
              <small>Needs OpenHuddle for Mac, Windows or Linux</small>
            </a>
          )}
        </form>
      </main>
    </div>
  );
}

function DeviceSelect(props: { label: string; devices: MediaDeviceInfo[]; value?: string; onChange: (id: string) => void }) {
  if (props.devices.length === 0) return null;
  return (
    <label className="device-select">
      <span>{props.label}</span>
      <select value={props.value ?? props.devices[0]?.deviceId} onChange={(e) => props.onChange(e.target.value)}>
        {props.devices.map((d, i) => (
          <option key={d.deviceId || i} value={d.deviceId}>
            {d.label || `${props.label} ${i + 1}`}
          </option>
        ))}
      </select>
    </label>
  );
}
