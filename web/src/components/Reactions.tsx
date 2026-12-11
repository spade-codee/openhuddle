// Emoji reactions (ephemeral, over LiveKit data channels) and in-call notices
// ("Ada raised their hand", "Bob joined").
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataChannel, useRoomContext } from '@livekit/components-react';
import { Participant, RoomEvent } from 'livekit-client';
import { handRaisedAt } from '../lib';
import i18n from '../i18n';

/** Only these are ever rendered, whatever arrives over the wire. */
export const REACTIONS = ['👍', '👏', '😂', '😮', '❤️', '🎉'] as const;
const ALLOWED = new Set<string>(REACTIONS);
const MAX_BUBBLES = 14;
const BUBBLE_MS = 3200;
const SEND_GAP_MS = 350;

type Bubble = { id: number; emoji: string; name: string; left: number };
let nextId = 1;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function useReactions() {
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const lastSent = useRef(0);

  const show = useCallback((emoji: string, name: string) => {
    const id = nextId++;
    const left = 4 + Math.random() * 18; // % from the left of the stage
    setBubbles((b) => [...b.slice(-(MAX_BUBBLES - 1)), { id, emoji, name, left }]);
    setTimeout(() => setBubbles((b) => b.filter((x) => x.id !== id)), BUBBLE_MS);
  }, []);

  const { send } = useDataChannel('reaction', (msg) => {
    try {
      const { e } = JSON.parse(decoder.decode(msg.payload));
      if (typeof e === 'string' && ALLOWED.has(e)) show(e, msg.from?.name || msg.from?.identity || i18n.t('common.someone'));
    } catch {
      /* ignore malformed */
    }
  });

  const react = useCallback(
    (emoji: string) => {
      if (!ALLOWED.has(emoji)) return;
      const now = Date.now();
      if (now - lastSent.current < SEND_GAP_MS) return; // gentle rate limit
      lastSent.current = now;
      show(emoji, i18n.t('common.you'));
      send(encoder.encode(JSON.stringify({ e: emoji })), { reliable: false, topic: 'reaction' }).catch(() => {});
    },
    [send, show],
  );

  return { bubbles, react };
}

export function ReactionLayer({ bubbles }: { bubbles: Bubble[] }) {
  return (
    <div className="reaction-layer" aria-hidden>
      {bubbles.map((b) => (
        <div key={b.id} className="reaction" style={{ left: `${b.left}%` }}>
          <span className="reaction-emoji">{b.emoji}</span>
          <span className="reaction-name">{b.name}</span>
        </div>
      ))}
    </div>
  );
}

type Notice = { id: number; text: string };

/** Short pop-ups for things worth noticing without staring at the grid. */
export function useNotices() {
  const room = useRoomContext();
  const [notices, setNotices] = useState<Notice[]>([]);

  const push = useCallback((text: string, ms = 4000) => {
    const id = nextId++;
    setNotices((n) => [...n.slice(-3), { id, text }]);
    setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), ms);
  }, []);

  useEffect(() => {
    const nameOf = (p: Participant) => p.name || p.identity;

    const onAttrs = (changed: Record<string, string>, p: Participant) => {
      if (p.isLocal || !('hand' in changed)) return;
      if (handRaisedAt(changed)) push(i18n.t('notices.hand', { name: nameOf(p) }));
    };
    // Join/leave pop-ups get noisy in big meetings, so only show them in small ones.
    const small = () => room.remoteParticipants.size <= 15;
    const onJoin = (p: Participant) => small() && push(i18n.t('notices.joined', { name: nameOf(p) }));
    const onLeave = (p: Participant) => small() && push(i18n.t('notices.left', { name: nameOf(p) }));

    // Everyone is told when recording starts or stops.
    const onRec = (rec: boolean) => push(rec ? i18n.t('notices.recording') : i18n.t('notices.recordingStopped'), 6000);
    room.on(RoomEvent.RecordingStatusChanged, onRec);
    room.on(RoomEvent.ParticipantAttributesChanged, onAttrs);
    room.on(RoomEvent.ParticipantConnected, onJoin);
    room.on(RoomEvent.ParticipantDisconnected, onLeave);
    return () => {
      room.off(RoomEvent.RecordingStatusChanged, onRec);
      room.off(RoomEvent.ParticipantAttributesChanged, onAttrs);
      room.off(RoomEvent.ParticipantConnected, onJoin);
      room.off(RoomEvent.ParticipantDisconnected, onLeave);
    };
  }, [room, push]);

  return { notices, push };
}

export function Notices({ notices }: { notices: Notice[] }) {
  return (
    <div className="notices" role="status" aria-live="polite">
      {notices.map((n) => (
        <div key={n.id} className="notice">
          {n.text}
        </div>
      ))}
    </div>
  );
}
