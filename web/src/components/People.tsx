// Participants panel. Everyone sees who's here; the host also gets mute / remove / mute all / lock.
import { useEffect, useState } from 'react';
import { useParticipants } from '@livekit/components-react';
import { Participant, Track } from 'livekit-client';
import { colorFor, handRaisedAt, hostCall, initials, isHostMetadata } from '../lib';
import { MicIcon, MicOffIcon } from './Icons';

type Props = { token: string; isHost: boolean; onClose: () => void };

export default function People({ token, isHost, onClose }: Props) {
  const participants = useParticipants();
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  useEffect(() => {
    if (!isHost) return;
    hostCall<{ locked: boolean }>(token, 'status')
      .then((s) => setLocked(s.locked))
      .catch(() => {});
  }, [isHost, token]);

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setNote('');
    try {
      await fn();
      if (done) setNote(done);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  // Raised hands first (in the order they went up), then host, you, everyone else A–Z.
  const sorted = [...participants].sort((a, b) => {
    const ha = handRaisedAt(a.attributes);
    const hb = handRaisedAt(b.attributes);
    if (ha || hb) return (ha || Infinity) - (hb || Infinity);
    const rank = (p: Participant) => (isHostMetadata(p.metadata) ? 0 : p.isLocal ? 1 : 2);
    return rank(a) - rank(b) || (a.name || a.identity).localeCompare(b.name || b.identity);
  });
  const raisedCount = participants.filter((p) => handRaisedAt(p.attributes)).length;

  return (
    <aside className="side-panel" aria-label="People">
      <div className="chat-head">
        <strong>People ({participants.length})</strong>
        <button className="linkish" onClick={onClose}>
          Close
        </button>
      </div>

      {isHost && (
        <div className="host-tools">
          <button
            className="btn ghost small"
            disabled={busy === 'mute-all' || participants.length < 2}
            onClick={() =>
              run('mute-all', async () => {
                const r = await hostCall<{ muted: number }>(token, 'mute-all', {});
                setNote(r.muted ? `Muted ${r.muted} ${r.muted === 1 ? 'person' : 'people'}.` : 'Everyone else is already muted.');
              })
            }
          >
            <MicOffIcon size={16} /> Mute all
          </button>
          {raisedCount > 0 && (
            <button
              className="btn ghost small"
              disabled={busy === 'lower-hands'}
              onClick={() => run('lower-hands', () => hostCall(token, 'lower-hands', {}), 'All hands lowered.')}
            >
              ✋ Lower all ({raisedCount})
            </button>
          )}
          <label className="switch">
            <input
              type="checkbox"
              checked={locked}
              disabled={busy === 'lock'}
              onChange={(e) => {
                const next = e.target.checked;
                run('lock', async () => {
                  const r = await hostCall<{ locked: boolean }>(token, 'lock', { locked: next });
                  setLocked(r.locked);
                }, next ? 'Meeting locked. No one new can join.' : 'Meeting unlocked.');
              }}
            />
            <span className="track" aria-hidden />
            Lock meeting
          </label>
        </div>
      )}
      {note && <p className="panel-note">{note}</p>}

      <ul className="people-list">
        {sorted.map((p) => {
          const name = p.name || p.identity;
          const mic = p.getTrackPublication(Track.Source.Microphone);
          const micOn = !!mic && !mic.isMuted;
          const pHost = isHostMetadata(p.metadata);
          const canAct = isHost && !p.isLocal;
          const hand = handRaisedAt(p.attributes);
          return (
            <li key={p.identity} className="person">
              <span className="mini-avatar lg" style={{ background: colorFor(p.identity) }}>
                {initials(name)}
              </span>
              <span className="person-name">
                {name}
                {p.isLocal && <span className="muted"> (You)</span>}
                {pHost && <span className="tag">Host</span>}
              </span>
              {hand > 0 && (
                <span className="person-hand" title={`Hand raised at ${new Date(hand).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}>
                  ✋
                </span>
              )}
              <span className={`person-mic ${micOn ? '' : 'off'}`} aria-label={micOn ? 'Microphone on' : 'Microphone off'}>
                {micOn ? <MicIcon size={16} /> : <MicOffIcon size={16} />}
              </span>
              {canAct && (
                <span className="person-actions">
                  {hand > 0 && (
                    <button
                      className="linkish"
                      disabled={busy === `hand:${p.identity}`}
                      onClick={() => run(`hand:${p.identity}`, () => hostCall(token, 'lower-hand', { identity: p.identity }))}
                    >
                      Lower hand
                    </button>
                  )}
                  {micOn && mic?.trackSid && (
                    <button
                      className="linkish"
                      disabled={busy === `mute:${p.identity}`}
                      onClick={() => run(`mute:${p.identity}`, () => hostCall(token, 'mute', { identity: p.identity, trackSid: mic.trackSid }))}
                    >
                      Mute
                    </button>
                  )}
                  {confirmRemove === p.identity ? (
                    <>
                      <button
                        className="linkish danger-text"
                        disabled={busy === `remove:${p.identity}`}
                        onClick={() =>
                          run(`remove:${p.identity}`, () => hostCall(token, 'remove', { identity: p.identity }), `Removed ${name}.`).then(() =>
                            setConfirmRemove(null),
                          )
                        }
                      >
                        Confirm
                      </button>
                      <button className="linkish" onClick={() => setConfirmRemove(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button className="linkish" onClick={() => setConfirmRemove(p.identity)}>
                      Remove
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
