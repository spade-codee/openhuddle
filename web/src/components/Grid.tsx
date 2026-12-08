// Responsive gallery view: picks the column count that makes 16:9 tiles as large as possible.
import { useLayoutEffect, useRef, useState } from 'react';
import {
  TrackReferenceOrPlaceholder,
  VideoTrack,
  isTrackReference,
  useIsMuted,
  useIsSpeaking,
  useTracks,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import { colorFor, initials } from '../lib';
import { MicOffIcon } from './Icons';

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

export default function Grid() {
  const tracks = useTracks([{ source: Track.Source.Camera, withPlaceholder: true }], { onlySubscribed: false });
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 450 });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // You first, then everyone else in join order.
  const sorted = [...tracks].sort((a, b) => {
    if (a.participant.isLocal !== b.participant.isLocal) return a.participant.isLocal ? -1 : 1;
    return (a.participant.joinedAt?.getTime() ?? 0) - (b.participant.joinedAt?.getTime() ?? 0);
  });

  const { cols, tileW } = bestLayout(Math.max(1, sorted.length), size.w, size.h);

  return (
    <main className="grid-wrap" ref={box}>
      <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, ${tileW}px)`, gap: GAP }}>
        {sorted.map((t) => (
          <Tile key={`${t.participant.identity}`} trackRef={t} width={tileW} />
        ))}
      </div>
      {sorted.length === 1 && <p className="alone">You're the only one here. Copy the invite link to bring people in.</p>}
    </main>
  );
}

function Tile({ trackRef, width }: { trackRef: TrackReferenceOrPlaceholder; width: number }) {
  const p = trackRef.participant;
  const speaking = useIsSpeaking(p);
  const camMuted = useIsMuted(trackRef);
  const micMuted = useIsMuted({ participant: p, source: Track.Source.Microphone });
  const name = p.name || p.identity;
  const showVideo = isTrackReference(trackRef) && !camMuted;

  return (
    <div className={`tile ${speaking ? 'speaking' : ''}`} style={{ width, height: (width * 9) / 16 }} data-identity={p.identity}>
      {showVideo ? (
        <VideoTrack trackRef={trackRef} className={p.isLocal ? 'mirror' : ''} />
      ) : (
        <div className="avatar" style={{ background: colorFor(p.identity), fontSize: Math.max(18, width / 8) }}>
          {initials(name)}
        </div>
      )}
      <div className="nameplate">
        {micMuted && (
          <span className="muted-mic" aria-label="Microphone off">
            <MicOffIcon size={14} />
          </span>
        )}
        <span>
          {name}
          {p.isLocal ? ' (You)' : ''}
        </span>
      </div>
    </div>
  );
}
