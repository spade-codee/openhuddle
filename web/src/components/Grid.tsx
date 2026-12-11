// Video layout.
// - Gallery: picks the column count that makes 16:9 tiles as large as possible.
// - Spotlight: a pinned tile, a screen share, or (in speaker view) the active speaker fills the stage;
//   everyone else moves to a side strip. Double-click or use the pin button on any tile.
import { useTranslation } from 'react-i18next';
import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  TrackReferenceOrPlaceholder,
  VideoTrack,
  isTrackReference,
  useIsMuted,
  useIsSpeaking,
  useParticipantAttributes,
  useRoomContext,
  useTracks,
  useConnectionQualityIndicator,
} from '@livekit/components-react';
import { ConnectionQuality, Participant, RoomEvent, Track } from 'livekit-client';
import { colorFor, handRaisedAt, initials, isHostMetadata } from '../lib';
import { MicOffIcon, ScreenIcon, SignalIcon } from './Icons';

const GAP = 10;
const MIN_TILE_W = 180;

function bestLayout(n: number, w: number, h: number) {
  let best = { cols: 1, tileW: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const tileW = Math.min((w - GAP * (cols - 1)) / cols, ((h - GAP * (rows - 1)) / rows) * (16 / 9));
    if (tileW > best.tileW) best = { cols, tileW };
  }
  // Too many people to fit: keep tiles readable and let the grid scroll.
  if (best.tileW < MIN_TILE_W) {
    const cols = Math.max(1, Math.floor((w + GAP) / (MIN_TILE_W + GAP)));
    return { cols, tileW: (w - GAP * (cols - 1)) / cols };
  }
  return best;
}

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 450 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

const byJoinOrder = (a: TrackReferenceOrPlaceholder, b: TrackReferenceOrPlaceholder) => {
  if (a.participant.isLocal !== b.participant.isLocal) return a.participant.isLocal ? -1 : 1;
  return (a.participant.joinedAt?.getTime() ?? 0) - (b.participant.joinedAt?.getTime() ?? 0);
};

export type Layout = 'gallery' | 'speaker';

const keyOf = (t: TrackReferenceOrPlaceholder) => `${t.participant.identity}:${t.source}`;

/** Most recent remote speaker, kept until someone else talks (no flicker during pauses). */
function useStickySpeaker() {
  const room = useRoomContext();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    const on = (speakers: Participant[]) => {
      const remote = speakers.find((s) => !s.isLocal);
      if (remote) setId(remote.identity);
    };
    room.on(RoomEvent.ActiveSpeakersChanged, on);
    return () => {
      room.off(RoomEvent.ActiveSpeakersChanged, on);
    };
  }, [room]);
  return id;
}

/** `stage`: something that takes the main view instead of a video (the shared whiteboard). */
export default function Grid({ layout = 'gallery', stage, spotlight = null }: { layout?: Layout; stage?: ReactNode; spotlight?: string | null }) {
  const { t } = useTranslation();
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const [box, size] = useSize();
  const [pinned, setPinned] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const speaker = useStickySpeaker();

  const cameras = tracks.filter((t) => t.source === Track.Source.Camera).sort(byJoinOrder);
  // Show the most recent share first (remote shares before your own, so you don't stare at yourself).
  const shares = tracks
    .filter((t) => t.source === Track.Source.ScreenShare && isTrackReference(t))
    .sort((a, b) => Number(a.participant.isLocal) - Number(b.participant.isLocal));

  const all = [...shares, ...cameras];
  const pinnedRef = pinned ? all.find((t) => keyOf(t) === pinned) : undefined;
  const togglePin = (t: TrackReferenceOrPlaceholder) => setPinned((cur) => (cur === keyOf(t) ? null : keyOf(t)));

  // What gets the big tile: your own pin, then the host's spotlight (their screen share if they're
  // sharing, else their camera), then a screen share, then the active speaker (speaker view only).
  const spotRef = spotlight
    ? shares.find((t) => t.participant.identity === spotlight) ?? cameras.find((t) => t.participant.identity === spotlight)
    : undefined;
  let focus: TrackReferenceOrPlaceholder | undefined = pinnedRef ?? spotRef ?? shares[0];
  if (!focus && layout === 'speaker' && cameras.length > 1) {
    focus = cameras.find((t) => t.participant.identity === speaker) ?? cameras.find((t) => !t.participant.isLocal);
  }

  // The whiteboard takes the main view; everyone (and any screen share) moves to the strip.
  if (stage) {
    const stripW = Math.min(220, Math.max(150, size.w * 0.16));
    return (
      <main className="grid-wrap spotlight" ref={box}>
        <div className="spot-main">{stage}</div>
        <div className="spot-strip" style={{ width: stripW }}>
          {all.map((t) => (
            <Tile key={keyOf(t)} trackRef={t} width={stripW} />
          ))}
        </div>
      </main>
    );
  }

  if (focus) {
    const strip = all.filter((t) => keyOf(t) !== keyOf(focus!));
    const stripW = Math.min(260, Math.max(160, size.w * 0.2));
    return (
      <main className="grid-wrap spotlight" ref={box}>
        <div className="spot-main">
          <Tile trackRef={focus} width={Math.max(200, size.w - (strip.length ? stripW + GAP : 0))} fit pinned={!!pinnedRef} spotlit={!pinnedRef && focus === spotRef} onPin={() => togglePin(focus!)} />
        </div>
        {strip.length > 0 && (
          <div className="spot-strip" style={{ width: stripW }}>
            {strip.map((t) => (
              <Tile key={keyOf(t)} trackRef={t} width={stripW} onPin={() => togglePin(t)} />
            ))}
          </div>
        )}
      </main>
    );
  }

  // Gallery, paged so big meetings stay watchable (and only visible videos are downloaded).
  const perPage = size.w < 700 ? 6 : 25;
  const pages = Math.max(1, Math.ceil(cameras.length / perPage));
  const current = Math.min(page, pages - 1);
  const visible = cameras.slice(current * perPage, current * perPage + perPage);
  const navH = pages > 1 ? 44 : 0;
  const { cols, tileW } = bestLayout(Math.max(1, visible.length), size.w, size.h - navH);
  return (
    <main className="grid-wrap" ref={box}>
      <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, ${tileW}px)`, gap: GAP }}>
        {visible.map((t) => (
          <Tile key={keyOf(t)} trackRef={t} width={tileW} onPin={cameras.length > 1 ? () => togglePin(t) : undefined} />
        ))}
      </div>
      {pages > 1 && (
        <nav className="pager" aria-label={t('grid.pages')}>
          <button className="linkish" disabled={current === 0} onClick={() => setPage(current - 1)} aria-label={t('grid.prev')}>
            ‹ Prev
          </button>
          <span className="muted">
            {current + 1} / {pages}
          </span>
          <button className="linkish" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} aria-label={t('grid.next')}>
            Next ›
          </button>
        </nav>
      )}
      {cameras.length === 1 && <p className="alone">{t('grid.alone')}</p>}
    </main>
  );
}

type TileProps = { trackRef: TrackReferenceOrPlaceholder; width: number; fit?: boolean; pinned?: boolean; spotlit?: boolean; onPin?: () => void };

function Tile({ trackRef, width, fit, pinned, spotlit, onPin }: TileProps) {
  const { t } = useTranslation();

  const p = trackRef.participant;
  const isScreen = trackRef.source === Track.Source.ScreenShare;
  const speaking = useIsSpeaking(p);
  const videoMuted = useIsMuted(trackRef);
  const micMuted = useIsMuted({ participant: p, source: Track.Source.Microphone });
  const { attributes } = useParticipantAttributes({ participant: p });
  const handUp = !isScreen && handRaisedAt(attributes) > 0;
  const name = p.name || p.identity;
  const { quality } = useConnectionQualityIndicator({ participant: p });
  const weak = !isScreen && (quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost);
  const showVideo = isTrackReference(trackRef) && !videoMuted;

  return (
    <div
      className={`tile ${speaking && !isScreen ? 'speaking' : ''} ${isScreen ? 'screen' : ''} ${handUp ? 'hand' : ''} ${fit ? 'fit' : ''}`}
      onDoubleClick={onPin}
      style={fit ? { width: '100%', height: '100%' } : { width, height: (width * 9) / 16 }}
      data-identity={p.identity}
      data-source={trackRef.source}
    >
      {showVideo ? (
        <VideoTrack trackRef={trackRef} className={p.isLocal && !isScreen ? 'mirror' : ''} />
      ) : (
        <div className="avatar" style={{ background: colorFor(p.identity), fontSize: Math.max(16, width / 8) }}>
          {initials(name)}
        </div>
      )}
      {isScreen && p.isLocal && <div className="self-share-note">{t('grid.selfShare')}</div>}
      {onPin && (
        <button
          className={`pin-btn ${pinned ? 'on' : ''}`}
          onClick={onPin}
          title={pinned ? t('grid.unpin') : t('grid.pinTitle')}
          aria-label={pinned ? t('grid.unpinName', { name }) : t('grid.pinName', { name })}
          aria-pressed={!!pinned}
        >
          📌
        </button>
      )}
      {handUp && (
        <div className="hand-badge" aria-label={t('grid.handRaised')}>
          ✋
        </div>
      )}
      <div className="nameplate">
        {weak && (
          <span className={`net-weak ${quality}`} title={quality === ConnectionQuality.Lost ? t('grid.netLost') : t('grid.netPoor')} aria-label={quality === ConnectionQuality.Lost ? t('grid.netLost') : t('grid.netPoor')}>
            <SignalIcon size={14} />
          </span>
        )}
        {isScreen ? (
          <span className="screen-label" aria-hidden>
            <ScreenIcon size={14} />
          </span>
        ) : (
          micMuted && (
            <span className="muted-mic" aria-label={t('people.micOff')}>
              <MicOffIcon size={14} />
            </span>
          )
        )}
        <span>
          {isScreen ? (p.isLocal ? t('grid.yourScreen') : t('grid.theirScreen', { name })) : p.isLocal ? t('grid.nameYou', { name }) : name}
        </span>
        {spotlit && <span className="tag spot">⭐ {t('spotlight.tag')}</span>}
        {!isScreen && isHostMetadata(p.metadata) && <span className="tag">{t('people.host')}</span>}
        {!isScreen && !isHostMetadata(p.metadata) && attributes?.cohost && <span className="tag">{t('people.cohost')}</span>}
      </div>
    </div>
  );
}
