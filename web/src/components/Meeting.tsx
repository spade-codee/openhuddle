// In-call screen: connects to LiveKit and renders the grid + controls.
import { useEffect, useRef, useState } from 'react';
import { LiveKitRoom, RoomAudioRenderer, useChat, useConnectionState, useParticipants } from '@livekit/components-react';
import { ConnectionState, DisconnectReason, RoomOptions, VideoPresets } from 'livekit-client';
import { JoinChoices, fetchToken, livekitUrl, meetingLink } from '../lib';
import Grid from './Grid';
import Controls from './Controls';
import Chat from './Chat';
import People from './People';
import { MeetingContext } from './MeetingContext';
import { Notices, ReactionLayer, useNotices, useReactions } from './Reactions';
import { LinkIcon, Logo, UsersIcon } from './Icons';

type Props = { room: string; choices: JoinChoices; onLeave: (message?: string) => void };
type Side = 'chat' | 'people' | null;

export default function Meeting({ room, choices, onLeave }: Props) {
  const [conn, setConn] = useState<{ token: string; url: string; host: boolean } | null>(null);
  const [error, setError] = useState('');
  const everConnected = useRef(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchToken(room, choices.name), livekitUrl()])
      .then(([{ token, host }, url]) => !cancelled && setConn({ token, url, host }))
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
        <button className="btn primary" onClick={() => onLeave()}>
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
      onDisconnected={(reason) => {
        // A disconnect before we ever connected means the media server was unreachable.
        if (everConnected.current) {
          if (reason === DisconnectReason.PARTICIPANT_REMOVED) onLeave('The host removed you from the meeting.');
          else if (reason === DisconnectReason.ROOM_DELETED) onLeave('The meeting has ended.');
          else if (reason === DisconnectReason.DUPLICATE_IDENTITY) onLeave('You joined from another tab or device.');
          else onLeave();
        } else setError(`Couldn't connect to the media server at ${conn.url}. Is LiveKit running?`);
      }}
      onError={(e) => console.error('[openhuddle]', e)}
      onMediaDeviceFailure={() => console.warn('[openhuddle] camera or microphone unavailable')}
    >
      <MeetingContext.Provider value={{ room, token: conn.token, isHost: conn.host }}>
        <MeetingBody room={room} token={conn.token} isHost={conn.host} />
      </MeetingContext.Provider>
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}

// Lives for the whole call so chat history survives opening/closing the panel.
function MeetingBody({ room, token, isHost }: { room: string; token: string; isHost: boolean }) {
  const { chatMessages, send, isSending } = useChat();
  const [side, setSide] = useState<Side>(null);
  const chatOpen = side === 'chat';
  const [seen, setSeen] = useState(0);
  const toggle = (s: Side) => setSide((cur) => (cur === s ? null : s));
  const { bubbles, react } = useReactions();
  const notices = useNotices();

  useEffect(() => {
    if (chatOpen) setSeen(chatMessages.length);
  }, [chatOpen, chatMessages.length]);
  const unread = chatOpen ? 0 : chatMessages.filter((m, i) => i >= seen && !m.from?.isLocal).length;

  return (
    <>
      <MeetingHeader room={room} isHost={isHost} peopleOpen={side === 'people'} onPeople={() => toggle('people')} />
      <ConnectionBanner />
      <div className="stage">
        <div className="stage-main">
          <Grid />
          <ReactionLayer bubbles={bubbles} />
          <Notices notices={notices} />
        </div>
        {chatOpen && <Chat messages={chatMessages} send={send} sending={isSending} onClose={() => setSide(null)} />}
        {side === 'people' && <People token={token} isHost={isHost} onClose={() => setSide(null)} />}
      </div>
      <Controls chatOpen={chatOpen} unread={unread} onToggleChat={() => toggle('chat')} onReact={react} />
    </>
  );
}

function MeetingHeader(props: { room: string; isHost: boolean; peopleOpen: boolean; onPeople: () => void }) {
  const { room, isHost, peopleOpen, onPeople } = props;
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
        {isHost && <span className="tag">You're the host</span>}
      </div>
      <div className="header-right">
        <button className="chip" onClick={copy} title="Copy meeting link">
          <LinkIcon size={16} /> {copied ? 'Link copied' : 'Copy invite link'}
        </button>
        <button className={`chip ${peopleOpen ? 'on' : ''}`} onClick={onPeople} title="People in this meeting" aria-pressed={peopleOpen}>
          <UsersIcon size={16} /> {participants.length}
        </button>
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
