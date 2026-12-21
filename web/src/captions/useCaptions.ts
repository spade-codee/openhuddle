// Live captions (#15). Each person's own device turns their own speech into text with Whisper and
// sends the words to the people who have captions on. One transcription per speaker, no server
// and no cloud: audio never leaves the device it was recorded on.
//
// Data channel topic "captions":
//   { k: 'want', on }                 "I'm viewing captions" (announced to everyone, re-sent to joiners)
//   { k: 'line', seq, text, final }   a caption line; partials update in place until the final one
import { useCallback, useEffect, useRef, useState } from 'react';
import { useDataChannel, useLocalParticipant, useRoomContext } from '@livekit/components-react';
import { Participant, RoomEvent } from 'livekit-client';
import { prefs } from '../lib';
import { isConnected, whenConnected } from '../connected';
import i18n from '../i18n';
import { captureTrack } from './capture';
import { cleanCaption, formatTranscript, Segmenter, type Segment, type TranscriptLine } from './segmenter';
import { getTranscriber, type TranscriberStatus } from './transcriber';

export type LiveLine = { identity: string; name: string; seq: number; text: string; final: boolean; at: number };

const KEEP_MS = 6000; // how long a finished line stays on screen
const MAX_SPEAKERS = 3;
const MAX_TEXT = 500;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function captionsSupported() {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined' && typeof AudioWorkletNode !== 'undefined' && typeof WebAssembly !== 'undefined';
}

export function useCaptions(roomName: string, notify?: (text: string, ms?: number) => void) {
  const room = useRoomContext();
  const { localParticipant, isMicrophoneEnabled, microphoneTrack } = useLocalParticipant();
  const me = localParticipant.identity;
  const [on, setOn] = useState(false);
  const [share, setShareState] = useState(prefs.get('captions-share') !== 'off');
  const [status, setStatus] = useState<TranscriberStatus>({ state: 'idle' });
  const [wanters, setWanters] = useState<ReadonlySet<string>>(new Set());
  const [lines, setLines] = useState<LiveLine[]>([]);
  const [transcriptSize, setTranscriptSize] = useState(0);
  const transcript = useRef<TranscriptLine[]>([]);
  const onRef = useRef(on);
  onRef.current = on;

  const show = useCallback((identity: string, name: string, seq: number, text: string, final: boolean) => {
    if (!onRef.current) return;
    const at = Date.now();
    setLines((cur) => {
      const rest = cur.filter((l) => l.identity !== identity);
      if (!text) return rest; // an empty final clears a partial that turned out to be nothing
      return [...rest, { identity, name, seq, text, final, at }].slice(-MAX_SPEAKERS);
    });
    if (final && text) {
      transcript.current.push({ name, text, at });
      setTranscriptSize(transcript.current.length);
    }
  }, []);

  const { send } = useDataChannel('captions', (msg) => {
    const from = msg.from;
    if (!from) return;
    let m: { k?: string; on?: unknown; seq?: unknown; text?: unknown; final?: unknown };
    try {
      m = JSON.parse(dec.decode(msg.payload));
    } catch {
      return;
    }
    if (m.k === 'want') {
      setWanters((cur) => {
        const next = new Set(cur);
        if (m.on === true) next.add(from.identity);
        else next.delete(from.identity);
        return next;
      });
    } else if (m.k === 'line' && typeof m.text === 'string' && typeof m.seq === 'number') {
      show(from.identity, from.name || from.identity, m.seq, m.text.slice(0, MAX_TEXT), m.final === true);
    }
  });
  const sendRef = useRef(send);
  sendRef.current = send;

  // Tell the room when I start/stop viewing captions, and tell newcomers if I'm viewing.
  useEffect(() => {
    const announce = (to?: string[]) =>
      sendRef.current(enc.encode(JSON.stringify({ k: 'want', on })), { reliable: true, topic: 'captions', destinationIdentities: to }).catch(() => {});
    const cancel = whenConnected(room, () => announce()); // never before connecting (see connected.ts)
    const joined = (p: Participant) => on && announce([p.identity]);
    const left = (p: Participant) =>
      setWanters((cur) => {
        if (!cur.has(p.identity)) return cur;
        const next = new Set(cur);
        next.delete(p.identity);
        return next;
      });
    room.on(RoomEvent.ParticipantConnected, joined);
    room.on(RoomEvent.ParticipantDisconnected, left);
    return () => {
      cancel();
      room.off(RoomEvent.ParticipantConnected, joined);
      room.off(RoomEvent.ParticipantDisconnected, left);
    };
  }, [on, room]);

  // Let people know their speech is being transcribed (on their own device) for others.
  const othersOn = [...wanters].some((id) => id !== me);
  const prevOthers = useRef(false);
  useEffect(() => {
    if (othersOn && !prevOthers.current && share && notify)
      notify(i18n.t('captions.othersOn'), 6000);
    prevOthers.current = othersOn;
  }, [othersOn, share, notify]);

  // Transcribe my mic while anyone (me included) is viewing captions.
  const mst = microphoneTrack?.track?.mediaStreamTrack;
  const transcribing = captionsSupported() && share && isMicrophoneEnabled && !!mst && (on || othersOn);
  const wantersRef = useRef(wanters);
  wantersRef.current = wanters;
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    if (!transcribing || !mst) return;
    let stopped = false;
    let stop = () => {};
    const t = getTranscriber();
    t.load(setStatus);
    let seg: Segmenter | null = null;

    const emit = (seq: number, text: string, final: boolean) => {
      show(me, 'You', seq, text, final);
      const to = [...wantersRef.current].filter((id) => id !== me);
      if (to.length && isConnected(room))
        sendRef.current(enc.encode(JSON.stringify({ k: 'line', seq, text, final })), { reliable: true, topic: 'captions', destinationIdentities: to }).catch(() => {});
    };
    const handle = (s: Segment) => {
      if (statusRef.current.state !== 'ready') return; // still downloading the model: skip
      t.transcribe(s.audio, { droppable: s.kind === 'partial' })
        .then((raw) => {
          if (raw == null) return;
          const text = cleanCaption(raw).slice(0, MAX_TEXT);
          if (text || s.kind === 'final') emit(s.seq, text, s.kind === 'final');
        })
        .catch(() => {});
    };

    captureTrack(mst, (samples, rate) => {
      seg ??= new Segmenter({ inputRate: rate });
      seg.push(samples).forEach(handle);
    })
      .then((cap) => {
        if (stopped) cap.stop();
        else
          stop = () => {
            cap.stop();
            seg?.flush().forEach(handle); // finish the sentence that was cut off
          };
      })
      .catch((e) => setStatus({ state: 'error', message: (e as Error).message }));

    return () => {
      stopped = true;
      stop();
    };
  }, [transcribing, mst, me, show]);

  // Fade out finished lines.
  useEffect(() => {
    if (!lines.length) return;
    const id = setInterval(() => {
      const now = Date.now();
      setLines((cur) => (cur.some((l) => now - l.at > KEEP_MS) ? cur.filter((l) => now - l.at <= KEEP_MS || !l.final) : cur));
    }, 1000);
    return () => clearInterval(id);
  }, [lines.length]);

  const setShare = (v: boolean) => {
    setShareState(v);
    prefs.set('captions-share', v ? 'on' : 'off');
  };

  const toggle = () => {
    setOn((v) => {
      if (v) setLines([]);
      return !v;
    });
  };

  const download = () => {
    const blob = new Blob([formatTranscript(roomName, transcript.current)], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `openhuddle-${roomName}-transcript.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return {
    supported: captionsSupported(),
    on,
    toggle,
    lines,
    status,
    transcribing,
    othersOn,
    share,
    setShare,
    transcriptSize,
    download,
    /** A copy of the transcript so far (for AI notes). */
    transcriptLines: () => transcript.current.slice(),
    micOff: !isMicrophoneEnabled,
  };
}
