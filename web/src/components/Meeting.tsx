// In-call screen: connects to LiveKit and renders the grid + controls.
import { useEffect, useRef, useState } from 'react';
import { LiveKitRoom, RoomAudioRenderer, useChat, useConnectionState, useParticipants } from '@livekit/components-react';
import { ConnectionState, RoomOptions, VideoPresets } from 'livekit-client';
import { JoinChoices, fetchToken, livekitUrl, meetingLink } from '../lib';
import Grid from './Grid';
import Controls from './Controls';
import Chat from './Chat';
import { LinkIcon, Logo, UsersIcon } from './Icons';

type Props = { room: string; choices: JoinChoices; onLeave: () => void };

export default function Meeting({ room, choices, onLeave }: Props) {
  const [conn, setConn] = useState<{ token: string; url: string } | null>(null);
  const [error, setError] = useState('');
  const everConnected = useRef(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchToken(room, choices.name), livekitUrl()])
      .then(([token, url]) => !cancelled && setConn({ token, url }))
      .catch((e: Error) => !cancelled && setError(e.message || 'Could not join the meeting.'));
    return () => {
      cancelled = true;
    };
  }, [room, choices.name]);

  if (error) {
    return (
      <div className="center-screen">
        <h2>Couldn't join</h2>
        <p className="error">{error}</p>
        <button className="btn primary" onClick={onLeave}>
          Back
        </button>
      </div>
    );
  }
  if (!conn) return <div className="center-screen muted">Joining {room}…</div>;

  const options: RoomOptions = {
    adaptiveStream: true, // only download the resolution each tile actually needs
    dynacast: true, // stop sending layers nobody is watching
    videoCaptureDefaults: { deviceId: choices.videoDeviceId, resolution: VideoPresets.h720.resolution },
    audioCaptureDefaults: { deviceId: choices.audioDeviceId, echoCancellation: true, noiseSuppression: true },
    publishDefaults: { simulcast: true },
  };

  return (
    <LiveKitRoom
      className="meeting"
      serverUrl={conn.url}
      token={conn.token}
      connect
      audio={choices.audioEnabled}
      video={choices.videoEnabled}
      options={options}
      onConnected={() => (everConnected.current = true)}
      onDisconnected={() => {
        // A disconnect before we ever connected means the media server was unreachable.
        if (everConnected.current) onLeave();
        else setError(`Couldn't connect to the media server at ${conn.url}. Is LiveKit running?`);
      }}
      onError={(e) => console.error('[openhuddle]', e)}
      onMediaDeviceFailure={() => console.warn('[openhuddle] camera or microphone unavailable')}
    >
      <MeetingBody room={room} />
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}

// Lives for the whole call so chat history survives opening/closing the panel.
function MeetingBody({ room }: { room: string }) {
  const { chatMessages, send, isSending } = useChat();
  const [chatOpen, setChatOpen] = useState(false);
  const [seen, setSeen] = useState(0);

  useEffect(() => {
    if (chatOpen) setSeen(chatMessages.length);
  }, [chatOpen, chatMessages.length]);
  const unread = chatOpen ? 0 : chatMessages.filter((m, i) => i >= seen && !m.from?.isLocal).length;

  return (
    <>
      <MeetingHeader room={room} />
      <ConnectionBanner />
      <div className="stage">
        <Grid />
        {chatOpen && <Chat messages={chatMessages} send={send} sending={isSending} onClose={() => setChatOpen(false)} />}
      </div>
      <Controls chatOpen={chatOpen} unread={unread} onToggleChat={() => setChatOpen((o) => !o)} />
    </>
  );
}

function MeetingHeader({ room }: { room: string }) {
  const participants = useParticipants();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(meetingLink(room));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      prompt('Copy this meeting link:', meetingLink(room));
    }
  }

  return (
    <header className="meeting-header">
      <div className="brand small">
        <Logo size={22} /> <code>{room}</code>
      </div>
      <div className="header-right">
        <button className="chip" onClick={copy} title="Copy meeting link">
          <LinkIcon size={16} /> {copied ? 'Link copied' : 'Copy invite link'}
        </button>
        <span className="chip" title="People in this meeting">
          <UsersIcon size={16} /> {participants.length}
        </span>
      </div>
    </header>
  );
}

function ConnectionBanner() {
  const state = useConnectionState();
  if (state === ConnectionState.Connected) return null;
  const text =
    state === ConnectionState.Reconnecting || state === ConnectionState.SignalReconnecting
      ? 'Connection lost. Reconnecting…'
      : state === ConnectionState.Connecting
        ? 'Connecting…'
        : null;
  return text ? <div className="banner">{text}</div> : null;
}
