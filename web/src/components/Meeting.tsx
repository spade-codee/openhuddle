// In-call screen: connects to LiveKit and renders the grid + controls.
import { CommandsProvider, mod, useCommands, usePalette } from '../commands';
import { pipSupported, usePictureInPicture } from '../pip';
import { e2eeSupported, keyFor, keyFromInput, rememberKey, useEncryptedRoom } from '../e2ee';
import AskUnmute from './AskUnmute';
import { useAskUnmute, useDecryptionWarnings, useSpotlight, useTalkTime } from '../meetingSignals';
import NotesPanel from './NotesPanel';
import { useFeatures } from '../features';
import { useCaptions } from '../captions/useCaptions';
import { CaptionsOverlay } from '../captions/CaptionsOverlay';
import { Trans, useTranslation } from 'react-i18next';
import { FormEvent, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useChat,
  useRoomContext,
  useConnectionState,
  useLocalParticipant,
  useParticipantAttribute,
  useParticipants,
} from '@livekit/components-react';
import { ConnectionState, DisconnectReason, RoomOptions, VideoPresets } from 'livekit-client';
import { ApiError, JoinChoices, cancelLobby, fetchToken, livekitUrl, meetingLink, passcodeFromUrl, pollLobby, prefs } from '../lib';
import Grid, { Layout } from './Grid';
import Controls from './Controls';
import Chat from './Chat';
import People from './People';
import { BreakoutInfo, BreakoutPanel, GoTo, useBreakoutFlow } from './Breakouts';
import { PollsPanel, usePolls } from './Polls';
import { useWhiteboard } from './useWhiteboard';

// Excalidraw is large; load it only when a whiteboard is opened, with fonts served by us (no CDN).
const WhiteboardCanvas = lazy(() => {
  (window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = '/excalidraw-assets/';
  return import('./WhiteboardCanvas');
});
import { MeetingContext, useMeeting } from './MeetingContext';
import { useHostSettings } from './useHostSettings';
import { useRecording } from './useRecording';
import { Notices, ReactionLayer, useNotices, useReactions } from './Reactions';
import { LinkIcon, Logo, UsersIcon } from './Icons';

type Props = { room: string; choices: JoinChoices; onLeave: (message?: string) => void };
type Side = 'chat' | 'people' | 'breakouts' | 'polls' | 'notes' | null;

type Conn = { token: string; url: string; host: boolean; e2ee: boolean };
type Gate =
  | { step: 'fetching' }
  | { step: 'passcode'; error?: string }
  | { step: 'waiting'; requestId: string }
  | { step: 'error'; title: string; message: string }
  | { step: 'ready'; conn: Conn };

const LOBBY_POLL_MS = 2000;

export default function Meeting({ room, choices, onLeave }: Props) {
  const { t } = useTranslation();
  const [gate, setGate] = useState<Gate>({ step: 'fetching' });
  const everConnected = useRef(false);
  // Which room we're in: the main meeting, or a breakout room (with its own token).
  const [active, setActive] = useState<{ token: string; breakout: BreakoutInfo | null } | null>(null);
  const [media, setMedia] = useState({ audio: choices.audioEnabled, video: choices.videoEnabled });
  const switching = useRef(false);
  // End-to-end encryption: the key comes from the link's #fragment (never sent to the server).
  const [e2eeKey, setE2eeKey] = useState<string | null>(() => keyFor(room));
  const options = useMemo<RoomOptions>(
    () => ({
      adaptiveStream: true, // only download the resolution each tile actually needs
      dynacast: true, // stop sending layers nobody is watching
      videoCaptureDefaults: { deviceId: choices.videoDeviceId, resolution: VideoPresets.h720.resolution },
      audioCaptureDefaults: { deviceId: choices.audioDeviceId, echoCancellation: true, noiseSuppression: true },
      publishDefaults: { simulcast: true },
    }),
    [choices.videoDeviceId, choices.audioDeviceId],
  );
  const connectionKey = gate.step === 'ready' ? (active?.token ?? gate.conn.token) : '';
  const encryptedRoom = useEncryptedRoom(e2eeKey && connectionKey && e2eeSupported() ? e2eeKey : null, options, connectionKey);
  const goTo = useCallback(
    (next: { token: string; breakout: BreakoutInfo | null }, m?: { audio: boolean; video: boolean }) => {
      switching.current = true;
      if (m) setMedia(m);
      setActive(next);
    },
    [],
  );

  // Ask for a token; handles passcode prompts and the waiting room.
  const request = useCallback(
    async (passcode?: string) => {
      setGate({ step: 'fetching' });
      const pc = passcode ?? (passcodeFromUrl() || prefs.get(`pwd:${room}`) || undefined);
      try {
        const [result, url] = await Promise.all([fetchToken(room, choices.name, pc), livekitUrl()]);
        if (pc) prefs.set(`pwd:${room}`, pc);
        if (result.kind === 'waiting') setGate({ step: 'waiting', requestId: result.requestId });
        else setGate({ step: 'ready', conn: { token: result.token, host: result.host, url, e2ee: result.e2ee } });
      } catch (e) {
        if (e instanceof ApiError && e.body.needsPasscode) {
          // A remembered/linked passcode that's now wrong shouldn't be retried silently.
          prefs.set(`pwd:${room}`, '');
          setGate({ step: 'passcode', error: passcode !== undefined ? e.message : undefined });
        } else {
          setGate({ step: 'error', title: t('meeting.cantJoin'), message: (e as Error).message || t('meeting.cantJoinMsg') });
        }
      }
    },
    [room, choices.name],
  );

  useEffect(() => {
    request();
  }, [request]);

  // Waiting room: poll until the host decides.
  useEffect(() => {
    if (gate.step !== 'waiting') return;
    const { requestId } = gate;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const r = await pollLobby(requestId);
        if (stopped) return;
        if (r.status === 'admitted') {
          setGate({ step: 'ready', conn: { token: r.token, host: r.host, url: await livekitUrl(), e2ee: !!r.e2ee } });
          return;
        }
        if (r.status === 'denied') {
          setGate({ step: 'error', title: t('meeting.denied'), message: t('meeting.deniedMsg') });
          return;
        }
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiError && e.status === 404) {
          setGate({ step: 'error', title: t('meeting.expired'), message: e.message });
          return;
        }
        // network blip: keep trying
      }
      if (!stopped) timer = setTimeout(tick, LOBBY_POLL_MS);
    };
    timer = setTimeout(tick, LOBBY_POLL_MS);
    const onUnload = () => cancelLobby(requestId);
    addEventListener('pagehide', onUnload);
    return () => {
      stopped = true;
      clearTimeout(timer);
      removeEventListener('pagehide', onUnload);
    };
  }, [gate]);

  if (gate.step === 'error') {
    return (
      <div className="center-screen">
        <h2>{gate.title}</h2>
        <p className="error">{gate.message}</p>
        <div className="row">
          <button className="btn primary" onClick={() => request()}>
            {t('meeting.tryAgain')}
          </button>
          <button className="btn ghost" onClick={() => onLeave()}>
            {t('common.back')}
          </button>
        </div>
      </div>
    );
  }
  if (gate.step === 'passcode') {
    return <PasscodeForm room={room} error={gate.error} onSubmit={(pc) => request(pc)} onCancel={() => onLeave()} />;
  }
  if (gate.step === 'waiting') {
    return (
      <div className="center-screen">
        <div className="pulse" aria-hidden />
        <h2>{t('meeting.waiting')}</h2>
        <p className="muted">
          <Trans i18nKey="meeting.waitingMsg" values={{ room }} components={{ code: <code /> }} />
        </p>
        <button
          className="btn ghost"
          onClick={() => {
            cancelLobby(gate.requestId);
            onLeave();
          }}
        >
          {t('meeting.leaveWaiting')}
        </button>
      </div>
    );
  }
  if (gate.step !== 'ready') return <div className="center-screen muted">{t('meeting.joining', { room })}</div>;
  const conn = gate.conn;
  const act = active ?? { token: conn.token, breakout: null };
  if (conn.e2ee && !e2eeKey) {
    return (
      <KeyPrompt
        room={room}
        onKey={(k) => {
          rememberKey(room, k);
          setE2eeKey(k);
        }}
        onCancel={() => onLeave()}
      />
    );
  }
  if (e2eeKey && !e2eeSupported()) {
    return (
      <div className="center-screen narrow">
        <h2>{t('e2ee.unsupportedTitle')}</h2>
        <p className="muted">{t('e2ee.unsupported')}</p>
        <button className="btn ghost" onClick={() => onLeave()}>
          {t('common.back')}
        </button>
      </div>
    );
  }
  if (e2eeKey && !encryptedRoom) return <div className="center-screen muted">{t('e2ee.settingUp')}</div>;


  return (
    <LiveKitRoom
      key={act.token}
      className="meeting"
      serverUrl={conn.url}
      token={act.token}
      connect
      audio={media.audio}
      video={media.video}
      options={encryptedRoom ? undefined : options}
      room={encryptedRoom ?? undefined}
      onConnected={() => {
        everConnected.current = true;
        switching.current = false;
      }}
      onDisconnected={(reason) => {
        // Moving between the main room and a breakout room isn't leaving.
        if (switching.current) return;
        // A disconnect before we ever connected means the media server was unreachable.
        if (everConnected.current) {
          if (reason === DisconnectReason.PARTICIPANT_REMOVED) onLeave(t('meeting.removed'));
          else if (reason === DisconnectReason.ROOM_DELETED) onLeave(t('meeting.ended'));
          else if (reason === DisconnectReason.DUPLICATE_IDENTITY) onLeave(t('meeting.duplicate'));
          else onLeave();
        } else setGate({ step: 'error', title: t('meeting.cantJoin'), message: t('meeting.noMediaServer', { url: conn.url }) });
      }}
      onError={(e) => console.error('[openhuddle]', e)}
      onMediaDeviceFailure={() => console.warn('[openhuddle] camera or microphone unavailable')}
    >
      <MeetingContext.Provider value={{ room, token: act.token, isHost: conn.host, e2eeKey: encryptedRoom ? e2eeKey : null }}>
        <CommandsProvider>
          <MeetingBody room={room} token={act.token} mainToken={conn.token} isHost={conn.host} breakout={act.breakout} goTo={goTo} />
        </CommandsProvider>
      </MeetingContext.Provider>
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}

// Lives for the whole call so chat history survives opening/closing the panel.
function MeetingBody(props: {
  room: string;
  token: string;
  mainToken: string;
  isHost: boolean;
  breakout: BreakoutInfo | null;
  goTo: (next: { token: string; breakout: BreakoutInfo | null }, m?: { audio: boolean; video: boolean }) => void;
}) {
  const { t } = useTranslation();
  const { room, token, mainToken, isHost: isOwner, breakout, goTo } = props;
  // Host powers: the meeting owner, or anyone the owner made a co-host (live, via participant attributes).
  const { localParticipant } = useLocalParticipant();
  const isCoHost = !!useParticipantAttribute('cohost', { participant: localParticipant });
  const isHost = isOwner || isCoHost;
  const { chatMessages, send, isSending } = useChat();
  // TEMP-DIAG
  const diagRoom = useRoomContext();
  useEffect(() => {
    (window as unknown as { __lkRoom: unknown }).__lkRoom = diagRoom;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const eng = (diagRoom as any).engine;
    w.__ensureLog = w.__ensureLog || [];
    w.__ensureLog.push(`mount state=${diagRoom.state}`);
    if (eng && !eng.__wrapped) {
      eng.__wrapped = true;
      const orig = eng.ensurePublisherConnected.bind(eng);
      eng.ensurePublisherConnected = (k: unknown) => {
        w.__ensureLog.push(`ensurePublisherConnected state=${diagRoom.state} hasPc=${!!eng.pcManager} ${new Error().stack}`);
        return orig(k);
      };
    }
  }, [diagRoom]);
  // Private messages this device sent: message id -> recipient (lives for the whole call).
  const sentTo = useRef(new Map<string, string>()).current;
  const [dmTo, setDmTo] = useState('');
  const [side, setSide] = useState<Side>(null);
  const chatOpen = side === 'chat';
  const [seen, setSeen] = useState(0);
  const toggle = (s: Side) => setSide((cur) => (cur === s ? null : s));
  const { bubbles, react } = useReactions();
  const { notices, push } = useNotices();
  const host = useHostSettings(token, isHost, (names) =>
    push(names.length === 1 ? `🚪 ${names[0]} is waiting to join` : `🚪 ${names.length} people are waiting to join`, 6000),
  );
  const waiting = host.settings?.lobby.length ?? 0;

  // Keep mic/camera as they are when moving between rooms.
  const move = useCallback<GoTo>(
    (next) => goTo(next, { audio: localParticipant.isMicrophoneEnabled, video: localParticipant.isCameraEnabled }),
    [goTo, localParticipant],
  );
  const flow = useBreakoutFlow({ mainToken, breakout, goTo: move, notify: push });
  const polls = usePolls(token, push);
  const board = useWhiteboard(token, push);
  const captions = useCaptions(room, push);
  const features = useFeatures();
  const spotlight = useSpotlight(push);
  const askUnmute = useAskUnmute();
  useDecryptionWarnings(push);
  const talkTime = useTalkTime();
  const pip = usePictureInPicture();
  const G = { meeting: t('palette.groups.meeting'), view: t('palette.groups.view') };
  useCommands('meeting', [
    { id: 'chat', group: G.meeting, label: t('palette.openChat'), keywords: 'message dm file', run: () => (setDmTo(''), setSide('chat')) },
    { id: 'people', group: G.meeting, label: t('meeting.people'), keywords: 'participants host mute', run: () => setSide('people') },
    { id: 'gallery', group: G.view, label: t('palette.galleryView'), keywords: 'grid layout', run: () => chooseLayout('gallery') },
    { id: 'speaker', group: G.view, label: t('palette.speakerView'), keywords: 'layout active', run: () => chooseLayout('speaker') },
    ...(pipSupported() ? [{ id: 'pip', group: G.view, label: pip.active ? t('pip.close') : t('pip.open'), keywords: 'picture in picture float mini window', run: pip.open }] : []),
  ]);
  const myName = localParticipant.name || localParticipant.identity;
  const canDraw = !board.state.hostsOnly || isHost;
  const canCloseBoard = isHost || board.state.openedBy === myName;

  // Tell people when they gain or lose co-host powers.
  const prevCo = useRef(isCoHost);
  useEffect(() => {
    if (prevCo.current !== isCoHost) push(isCoHost ? t('meeting.madeCohost') : t('meeting.noLongerCohost'), 6000);
    prevCo.current = isCoHost;
  }, [isCoHost, push]);
  const recording = useRecording(token, isHost);
  const [layout, setLayout] = useState<Layout>(prefs.get('layout') === 'speaker' ? 'speaker' : 'gallery');
  const chooseLayout = (l: Layout) => {
    setLayout(l);
    prefs.set('layout', l);
  };

  useEffect(() => {
    if (chatOpen) setSeen(chatMessages.length);
  }, [chatOpen, chatMessages.length]);
  const unread = chatOpen ? 0 : chatMessages.filter((m, i) => i >= seen && !m.from?.isLocal).length;

  return (
    <>
      <MeetingHeader
        room={room}
        isHost={isHost}
        isOwner={isOwner}
        passcode={host.settings?.passcode ?? null}
        waiting={waiting}
        recording={recording.active}
        layout={layout}
        onLayout={chooseLayout}
        peopleOpen={side === 'people'}
        onPeople={() => toggle('people')}
      />
      {isHost && waiting > 0 && side !== 'people' && (
        <button className="lobby-banner" onClick={() => setSide('people')}>
          🚪 {waiting === 1 ? t('meeting.oneWaiting', { name: host.settings!.lobby[0].name }) : t('meeting.manyWaiting', { count: waiting })} · <strong>{t('meeting.review')}</strong>
        </button>
      )}
      <ConnectionBanner />
      {flow.ui}
      <AskUnmute ask={askUnmute} />
      {pip.portal}
      <div className="stage">
        <div className="stage-main">
          <Grid
            layout={layout}
            spotlight={spotlight}
            stage={
              board.state.active ? (
                <Suspense fallback={<div className="center-screen muted">{t('meeting.loadingWhiteboard')}</div>}>
                  <WhiteboardCanvas token={token} board={board} canDraw={canDraw} isHost={isHost} canClose={canCloseBoard} />
                </Suspense>
              ) : undefined
            }
          />
          <ReactionLayer bubbles={bubbles} />
          <Notices notices={notices} />
          {captions.on || captions.transcribing ? <CaptionsOverlay lines={captions.lines} status={captions.status} transcribing={captions.transcribing && captions.on} /> : null}
        </div>
        {chatOpen && <Chat messages={chatMessages} send={send} sending={isSending} onClose={() => setSide(null)} sentTo={sentTo} initialTo={dmTo} />}
        {side === 'polls' && <PollsPanel token={token} isHost={isHost} state={polls} onClose={() => setSide(null)} />}
        {side === 'notes' && isHost && <NotesPanel token={token} room={room} captions={captions} onPostToChat={(text) => send(text)} onClose={() => setSide(null)} />}
        {side === 'breakouts' && isHost && !breakout && <BreakoutPanel mainToken={mainToken} goTo={move} onClose={() => setSide(null)} />}
        {side === 'people' && <People token={token} isHost={isHost} isOwner={isOwner} host={host} recording={recording} onClose={() => setSide(null)} onMessage={(id) => (setDmTo(id), setSide('chat'))} spotlight={spotlight} talkTime={talkTime} />}
      </div>
      <Controls
        chatOpen={chatOpen}
        unread={unread}
        onToggleChat={() => (setDmTo(''), toggle('chat'))}
        onReact={react}
        recording={recording}
        breakouts={isHost && !breakout ? { open: side === 'breakouts', toggle: () => toggle('breakouts') } : null}
        polls={{ open: side === 'polls', unseen: side === 'polls' ? 0 : polls.unseen, toggle: () => toggle('polls') }}
        notes={features.aiNotes && isHost ? { open: side === 'notes', toggle: () => toggle('notes') } : null}
        whiteboard={{
          active: board.state.active,
          // Open it, or close it if you're allowed to; otherwise the button is disabled while it's open.
          disabled: board.state.active ? !canCloseBoard : board.state.hostsOnly && !isHost,
          toggle: () => board.setOpen(!board.state.active),
        }}
        captions={captions}
      />
    </>
  );
}

function MeetingHeader(props: {
  room: string;
  isHost: boolean;
  isOwner: boolean;
  passcode: string | null;
  waiting: number;
  recording: boolean;
  layout: Layout;
  onLayout: (l: Layout) => void;
  peopleOpen: boolean;
  onPeople: () => void;
}) {
  const { t } = useTranslation();
  const { room, isHost, isOwner, passcode, waiting, recording, layout, onLayout, peopleOpen, onPeople } = props;
  const participants = useParticipants();
  const [copied, setCopied] = useState(false);
  const { e2eeKey } = useMeeting();
  const { openPalette } = usePalette();
  useCommands('header', [{ id: 'copy-link', group: t('palette.groups.meeting'), label: t('meeting.copyInvite'), keywords: 'share invite url', run: () => copy() }]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(meetingLink(room, passcode ?? (prefs.get(`pwd:${room}`) || null), e2eeKey));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      prompt(t('meeting.copyPrompt'), meetingLink(room, passcode ?? (prefs.get(`pwd:${room}`) || null), e2eeKey));
    }
  }

  return (
    <header className="meeting-header">
      <div className="brand small">
        <Logo size={22} /> <code>{room}</code>
        {isHost && <span className="tag">{isOwner ? t('meeting.youreHost') : t('meeting.youreCohost')}</span>}
        {e2eeKey && (
          <span className="tag e2ee" title={t('e2ee.badgeTitle')}>
            🔒 {t('e2ee.badge')}
          </span>
        )}
        {recording && (
          <span className="rec" role="status" title={t('meeting.recordingTitle')}>
            REC
          </span>
        )}
      </div>
      <div className="header-right">
        <div className="seg" role="group" aria-label={t('meeting.layout')}>
          <button className={layout === 'gallery' ? 'on' : ''} onClick={() => onLayout('gallery')} aria-pressed={layout === 'gallery'}>
            {t('meeting.gallery')}
          </button>
          <button className={layout === 'speaker' ? 'on' : ''} onClick={() => onLayout('speaker')} aria-pressed={layout === 'speaker'}>
            {t('meeting.speaker')}
          </button>
        </div>
        <button className="chip palette-chip" onClick={openPalette} title={t('palette.title')} aria-label={t('palette.title')}>
          <kbd>{mod}K</kbd>
        </button>
        <button className="chip" onClick={copy} title={t('meeting.copyLink')}>
          <LinkIcon size={16} /> {copied ? t('meeting.linkCopied') : t('meeting.copyInvite')}
        </button>
        <button className={`chip ${peopleOpen ? 'on' : ''}`} onClick={onPeople} title={t('meeting.people')} aria-pressed={peopleOpen}>
          <UsersIcon size={16} /> {participants.length}
          {waiting > 0 && <span className="chip-badge">{waiting}</span>}
        </button>
      </div>
    </header>
  );
}

function ConnectionBanner() {
  const { t } = useTranslation();
  const state = useConnectionState();
  if (state === ConnectionState.Connected) return null;
  const text =
    state === ConnectionState.Reconnecting || state === ConnectionState.SignalReconnecting
      ? t('meeting.reconnecting')
      : state === ConnectionState.Connecting
        ? t('meeting.connecting')
        : null;
  return text ? <div className="banner">{text}</div> : null;
}

function PasscodeForm(props: { room: string; error?: string; onSubmit: (pc: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [pc, setPc] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pc.trim()) props.onSubmit(pc.trim());
  };
  return (
    <form className="center-screen narrow" onSubmit={submit}>
      <h2>{t('meeting.enterPasscode')}</h2>
      <p className="muted">
        <Trans i18nKey="meeting.protected" values={{ room: props.room }} components={{ code: <code /> }} />
      </p>
      <label className="field wide">
        <span>{t('meeting.passcode')}</span>
        <input autoFocus value={pc} onChange={(e) => setPc(e.target.value)} maxLength={20} autoComplete="off" spellCheck={false} />
      </label>
      {props.error && <p className="error">{props.error}</p>}
      <div className="row">
        <button className="btn primary" type="submit" disabled={!pc.trim()}>
          {t('common.join')}
        </button>
        <button className="btn ghost" type="button" onClick={props.onCancel}>
          {t('common.back')}
        </button>
      </div>
    </form>
  );
}

function KeyPrompt(props: { room: string; onKey: (key: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const k = keyFromInput(value);
    if (!k) return setError(t('e2ee.badKey'));
    props.onKey(k);
  };
  return (
    <form className="center-screen narrow" onSubmit={submit}>
      <h2>🔒 {t('e2ee.needKeyTitle')}</h2>
      <p className="muted">{t('e2ee.needKey')}</p>
      <label className="field wide">
        <span>{t('e2ee.linkOrKey')}</span>
        <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn primary" type="submit" disabled={!value.trim()}>
          {t('common.join')}
        </button>
        <button className="btn ghost" type="button" onClick={props.onCancel}>
          {t('common.back')}
        </button>
      </div>
    </form>
  );
}
