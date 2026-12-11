// Small meeting-wide signals: who's spotlighted (room metadata, set by hosts), host requests to
// unmute, and talk time per person (measured locally from LiveKit's active-speaker events).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataChannel, useLocalParticipant, useRoomContext, useRoomInfo } from '@livekit/components-react';
import { Participant, RoomEvent } from 'livekit-client';
import i18n from './i18n';

export function parseRoomMeta(metadata?: string): { spotlight: string | null; by?: string } {
  try {
    const m = JSON.parse(metadata || '{}');
    return { spotlight: typeof m.spotlight === 'string' && m.spotlight ? m.spotlight : null, by: typeof m.by === 'string' ? m.by : undefined };
  } catch {
    return { spotlight: null };
  }
}

/** The identity everyone's view focuses on, set by a host. */
export function useSpotlight(notify?: (text: string, ms?: number) => void) {
  const { metadata } = useRoomInfo();
  const room = useRoomContext();
  const { spotlight, by } = parseRoomMeta(metadata);
  const prev = useRef<string | null>(spotlight);
  useEffect(() => {
    if (spotlight === prev.current) return;
    prev.current = spotlight;
    if (!notify) return;
    if (spotlight) {
      const p = spotlight === room.localParticipant.identity ? room.localParticipant : room.remoteParticipants.get(spotlight);
      notify(
        p?.isLocal ? i18n.t('spotlight.youNotice', { by: by || i18n.t('people.host') }) : i18n.t('spotlight.notice', { name: p?.name || p?.identity || i18n.t('common.someone') }),
        5000,
      );
    } else notify(i18n.t('spotlight.cleared'), 4000);
  }, [spotlight, by, notify, room]);
  return spotlight;
}

/** A host asked me to unmute. Returns the pending request (who asked) and actions. */
export function useAskUnmute() {
  const { localParticipant } = useLocalParticipant();
  const [from, setFrom] = useState<string | null>(null);
  useDataChannel('ask-unmute', (msg) => {
    try {
      const m = JSON.parse(new TextDecoder().decode(msg.payload));
      if (m.type === 'ask-unmute' && !localParticipant.isMicrophoneEnabled) setFrom(String(m.from || i18n.t('people.host')).slice(0, 60));
    } catch {
      /* ignore */
    }
  });
  // If they unmute some other way, the request is moot.
  useEffect(() => {
    if (from && localParticipant.isMicrophoneEnabled) setFrom(null);
  });
  return {
    from,
    accept: async () => {
      setFrom(null);
      await localParticipant.setMicrophoneEnabled(true);
    },
    dismiss: () => setFrom(null),
  };
}

export type TalkRow = { identity: string; name: string; ms: number; share: number };

/** Measures how long each person has spoken since this device joined. */
export function useTalkTime() {
  const room = useRoomContext();
  const totals = useRef(new Map<string, { ms: number; since: number | null; name: string }>());

  useEffect(() => {
    const update = (speakers: Participant[]) => {
      const now = Date.now();
      const speaking = new Set(speakers.map((p) => p.identity));
      for (const [id, e] of totals.current) {
        if (e.since !== null && !speaking.has(id)) {
          e.ms += now - e.since;
          e.since = null;
        }
      }
      for (const p of speakers) {
        const e = totals.current.get(p.identity) ?? { ms: 0, since: null, name: p.name || p.identity };
        e.name = p.name || p.identity;
        if (e.since === null) e.since = now;
        totals.current.set(p.identity, e);
      }
    };
    room.on(RoomEvent.ActiveSpeakersChanged, update);
    return () => {
      room.off(RoomEvent.ActiveSpeakersChanged, update);
    };
  }, [room]);

  return useCallback(function snapshot(): TalkRow[] {
    const now = Date.now();
    const rows = [...totals.current].map(([identity, e]) => ({ identity, name: e.name, ms: e.ms + (e.since !== null ? now - e.since : 0) }));
    const total = rows.reduce((a, r) => a + r.ms, 0) || 1;
    return rows
      .filter((r) => r.ms >= 1000)
      .map((r) => ({ ...r, share: r.ms / total }))
      .sort((a, b) => b.ms - a.ms);
  }, []);
}

export const formatDuration = (ms: number) => {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/** Encrypted meetings: tell people when someone's media can't be decrypted (wrong or missing key). */
export function useDecryptionWarnings(notify: (text: string, ms?: number) => void) {
  const room = useRoomContext();
  useEffect(() => {
    let last = 0;
    const onError = (_e: Error, participant?: Participant) => {
      if (!room.isE2EEEnabled || Date.now() - last < 15_000) return;
      last = Date.now();
      const name = participant ? participant.name || participant.identity : i18n.t('common.someone');
      notify(i18n.t('e2ee.decryptError', { name }), 8000);
    };
    room.on(RoomEvent.EncryptionError, onError);
    return () => {
      room.off(RoomEvent.EncryptionError, onError);
    };
  }, [room, notify]);
}
