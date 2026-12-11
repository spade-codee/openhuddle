// Video layout.
// - Gallery: picks the column count that makes 16:9 tiles as large as possible.
// - Spotlight: when someone shares their screen, it fills the stage and cameras move to a side strip.
import { useLayoutEffect, useRef, useState } from 'react';
import {
  TrackReferenceOrPlaceholder,
  VideoTrack,
  isTrackReference,
  useIsMuted,
  useIsSpeaking,
  useParticipantAttributes,
  useTracks,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import { colorFor, handRaisedAt, initials, isHostMetadata } from '../lib';
import { MicOffIcon, ScreenIcon } from './Icons';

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

export default function Grid() {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const [box, size] = useSize();

  const cameras = tracks.filter((t) => t.source === Track.Source.Camera).sort(byJoinOrder);
  // Show the most recent share first (remote shares before your own, so you don't stare at yourself).
  const shares = tracks
    .filter((t) => t.source === Track.Source.ScreenShare && isTrackReference(t))
    .sort((a, b) => Number(a.participant.isLocal) - Number(b.participant.isLocal));

  if (shares.length > 0) {
    const [main, ...otherShares] = shares;
    const strip = [...otherShares, ...cameras];
    const stripW = Math.min(260, Math.max(160, size.w * 0.2));
    return (
      <main className="grid-wrap spotlight" ref={box}>
        <div className="spot-main">
          <Tile trackRef={main} width={Math.max(200, size.w - stripW - GAP)} fit />
        </div>
        <div className="spot-strip" style={{ width: stripW }}>
          {strip.map((t) => (
            <Tile key={`${t.participant.identity}:${t.source}`} trackRef={t} width={stripW} />
          ))}
        </div>
      </main>
    );
  }

  const { cols, tileW } = bestLayout(Math.max(1, cameras.length), size.w, size.h);
  return (
    <main className="grid-wrap" ref={box}>
      <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, ${tileW}px)`, gap: GAP }}>
        {cameras.map((t) => (
          <Tile key={`${t.participant.identity}:${t.source}`} trackRef={t} width={tileW} />
        ))}
      </div>
      {cameras.length === 1 && <p className="alone">You're the only one here. Copy the invite link to bring people in.</p>}
    </main>
  );
}

function Tile({ trackRef, width, fit }: { trackRef: TrackReferenceOrPlaceholder; width: number; fit?: boolean }) {
  const p = trackRef.participant;
  const isScreen = trackRef.source === Track.Source.ScreenShare;
  const speaking = useIsSpeaking(p);
  const videoMuted = useIsMuted(trackRef);
  const micMuted = useIsMuted({ participant: p, source: Track.Source.Microphone });
  const { attributes } = useParticipantAttributes({ participant: p });
  const handUp = !isScreen && handRaisedAt(attributes) > 0;
  const name = p.name || p.identity;
  const showVideo = isTrackReference(trackRef) && !videoMuted;

  return (
    <div
      className={`tile ${speaking && !isScreen ? 'speaking' : ''} ${isScreen ? 'screen' : ''} ${handUp ? 'hand' : ''}`}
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
      {isScreen && p.isLocal && <div className="self-share-note">You're sharing your screen</div>}
      {handUp && (
        <div className="hand-badge" aria-label="Hand raised">
          ✋
        </div>
      )}
      <div className="nameplate">
        {isScreen ? (
          <span className="screen-label" aria-hidden>
            <ScreenIcon size={14} />
          </span>
        ) : (
          micMuted && (
            <span className="muted-mic" aria-label="Microphone off">
              <MicOffIcon size={14} />
            </span>
          )
        )}
        <span>
          {isScreen ? `${p.isLocal ? 'Your' : `${name}'s`} screen` : `${name}${p.isLocal ? ' (You)' : ''}`}
        </span>
        {!isScreen && isHostMetadata(p.metadata) && <span className="tag">Host</span>}
      </div>
    </div>
  );
}
