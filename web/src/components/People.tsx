// Participants panel. Everyone sees who's here; the host also gets mute / remove / mute all,
// meeting security (lock, waiting room, passcode) and the waiting-room queue.
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { useParticipants } from '@livekit/components-react';
import { Participant, Track } from 'livekit-client';
import { apiCall, colorFor, handRaisedAt, hostCall, initials, isHostMetadata, prefs } from '../lib';
import { MicIcon, MicOffIcon } from './Icons';
import { formatDuration, type TalkRow } from '../meetingSignals';
import type { HostControls } from './useHostSettings';
import { RecordingControls, formatSize } from './useRecording';

type Props = {
  token: string;
  /** has host powers (owner or co-host) */
  isHost: boolean;
  /** started the meeting: only the owner appoints co-hosts */
  isOwner: boolean;
  host: HostControls;
  recording: RecordingControls;
  onClose: () => void;
  /** Open chat with a private message to this person. */
  onMessage?: (identity: string) => void;
  /** Who's spotlighted for everyone. */
  spotlight?: string | null;
  /** Talk-time measurements (shown to hosts). */
  talkTime?: () => TalkRow[];
};

function randomPasscode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const r = crypto.getRandomValues(new Uint32Array(8));
  return Array.from(r, (n) => a[n % a.length]).join('');
}

function Toggle(p: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch row-switch">
      <span className="switch-text">
        {p.label}
        <small className="muted">{p.hint}</small>
      </span>
      <input type="checkbox" checked={p.checked} disabled={p.disabled} onChange={(e) => p.onChange(e.target.checked)} />
      <span className="track" aria-hidden />
    </label>
  );
}

export default function People({ token, isHost, isOwner, host, recording, onClose, onMessage, spotlight = null, talkTime }: Props) {
  const { t, i18n } = useTranslation();
  const participants = useParticipants();
  const s = host.settings;
  const lobby = s?.lobby ?? [];
  const [pcDraft, setPcDraft] = useState('');
  // Fresh download links each time the panel opens.
  useEffect(() => {
    if (isHost) recording.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost]);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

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
    const rank = (p: Participant) => (isHostMetadata(p.metadata) ? 0 : p.attributes?.cohost ? 1 : p.isLocal ? 2 : 3);
    return rank(a) - rank(b) || (a.name || a.identity).localeCompare(b.name || b.identity);
  });
  const raisedCount = participants.filter((p) => handRaisedAt(p.attributes)).length;

  return (
    <aside className="side-panel" aria-label={t('people.label')}>
      <div className="chat-head">
        <strong>{t('people.title', { count: participants.length })}</strong>
        <button className="linkish" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>

      {isHost && (
        <>
          <div className="host-tools">
            <button
              className="btn ghost small"
              disabled={busy === 'mute-all' || participants.length < 2}
              onClick={() =>
                run('mute-all', async () => {
                  const r = await hostCall<{ muted: number }>(token, 'mute-all', {});
                  setNote(r.muted ? t('people.mutedN', { count: r.muted }) : t('people.allMuted'));
                })
              }
            >
              <MicOffIcon size={16} /> {t('people.muteAll')}
            </button>
            {raisedCount > 0 && (
              <button
                className="btn ghost small"
                disabled={busy === 'lower-hands'}
                onClick={() => run('lower-hands', () => hostCall(token, 'lower-hands', {}), t('people.handsLowered'))}
              >
                ✋ {t('people.lowerAll', { count: raisedCount })}
              </button>
            )}
          </div>

          <div className="security">
            <Toggle
              label={t('people.lock')}
              hint={t('people.lockHint')}
              checked={!!s?.locked}
              disabled={!s || busy === 'lock'}
              onChange={(v) => run('lock', () => host.update({ locked: v }), v ? t('people.locked') : t('people.unlocked'))}
            />
            <Toggle
              label={t('schedule.waitingRoom')}
              hint={t('people.waitingHint')}
              checked={!!s?.waitingRoom}
              disabled={!s || busy === 'waiting'}
              onChange={(v) =>
                run('waiting', () => host.update({ waitingRoom: v }), v ? t('people.waitingOn') : t('people.waitingOff'))
              }
            />
            <div className="passcode-row">
              {s?.passcode ? (
                <>
                  <span>
                    Passcode <code>{s.passcode}</code>
                  </span>
                  <button className="linkish" disabled={busy === 'pc'} onClick={() => run('pc', () => host.update({ passcode: null }), t('people.passcodeRemoved'))}>
                    {t('people.remove')}
                  </button>
                </>
              ) : (
                <form
                  className="passcode-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = pcDraft.trim();
                    if (v) run('pc', () => host.update({ passcode: v }).then(() => setPcDraft('')), t('people.passcodeSet'));
                  }}
                >
                  <input
                    placeholder={t('people.setPasscode')}
                    value={pcDraft}
                    maxLength={20}
                    onChange={(e) => setPcDraft(e.target.value.replace(/[^A-Za-z0-9]/g, ''))}
                    aria-label={t('people.newPasscode')}
                  />
                  <button className="btn ghost small" type="submit" disabled={pcDraft.length < 4 || busy === 'pc'}>
                    {t('people.set')}
                  </button>
                  <button className="linkish" type="button" onClick={() => setPcDraft(randomPasscode())}>
                    {t('people.generate')}
                  </button>
                </form>
              )}
            </div>
          </div>

          {lobby.length > 0 && (
            <div className="lobby">
              <div className="lobby-head">
                <strong>{t('people.waitingToJoin', { count: lobby.length })}</strong>
                {lobby.length > 1 && (
                  <button className="btn primary small" disabled={busy === 'admit-all'} onClick={() => run('admit-all', () => host.admit('all'))}>
                    {t('people.admitAll')}
                  </button>
                )}
              </div>
              <ul className="people-list">
                {lobby.map((e) => (
                  <li key={e.id} className="person">
                    <span className="mini-avatar lg" style={{ background: colorFor(e.id) }}>
                      {initials(e.name)}
                    </span>
                    <span className="person-name">{e.name}</span>
                    <button className="btn primary small" disabled={busy === `admit:${e.id}`} onClick={() => run(`admit:${e.id}`, () => host.admit(e.id))}>
                      {t('people.admit')}
                    </button>
                    <button className="linkish" disabled={busy === `deny:${e.id}`} onClick={() => run(`deny:${e.id}`, () => host.deny(e.id))}>
                      {t('people.deny')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {isHost && recording.recordings.length > 0 && (
        <details className="recordings">
          <summary>{t('people.recordings', { count: recording.recordings.length })}</summary>
          <ul>
            {recording.recordings.map((r) => (
              <li key={r.file}>
                <span>
                  {new Date(r.created).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                  <small className="muted"> · {formatSize(r.size)}</small>
                </span>
                {/* Signed links expire after 15 minutes; reopening the panel refreshes them. */}
                <a href={r.url} download onClick={() => setTimeout(recording.refresh, 500)}>
                  {t('people.download')}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
      {note && <p className="panel-note">{note}</p>}

      <ul className="people-list">
        {sorted.map((p) => {
          const name = p.name || p.identity;
          const mic = p.getTrackPublication(Track.Source.Microphone);
          const micOn = !!mic && !mic.isMuted;
          const pHost = isHostMetadata(p.metadata);
          const pCo = !!p.attributes?.cohost;
          // Co-hosts can't act on the owner; nobody acts on themselves here.
          const canAct = isHost && !p.isLocal && !(pHost && !isOwner);
          const hand = handRaisedAt(p.attributes);
          return (
            <li key={p.identity} className="person">
              <span className="mini-avatar lg" style={{ background: colorFor(p.identity) }}>
                {initials(name)}
              </span>
              <span className="person-name">
                {name}
                {p.isLocal && <span className="muted"> {t('people.youSuffix')}</span>}
                {p.isLocal && <RenameSelf token={token} current={name} />}
                {!p.isLocal && onMessage && (
                  <button className="linkish rename" onClick={() => onMessage(p.identity)} aria-label={t('people.messageName', { name })}>
                    {t('people.message')}
                  </button>
                )}
                {pHost && <span className="tag">{t('people.host')}</span>}
                {!pHost && pCo && <span className="tag">{t('people.cohost')}</span>}
              </span>
              {hand > 0 && (
                <span className="person-hand" title={t('people.handAt', { time: new Date(hand).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) })}>
                  ✋
                </span>
              )}
              <span className={`person-mic ${micOn ? '' : 'off'}`} aria-label={micOn ? t('people.micOn') : t('people.micOff')}>
                {micOn ? <MicIcon size={16} /> : <MicOffIcon size={16} />}
              </span>
              {isHost && p.isLocal && (
                <span className="person-actions">
                  <button
                      className="linkish"
                      disabled={busy === `spot:${p.identity}`}
                      onClick={() =>
                        run(`spot:${p.identity}`, () => hostCall(token, 'spotlight', { identity: spotlight === p.identity ? null : p.identity }))
                      }
                    >
                      {spotlight === p.identity ? t('spotlight.remove') : t('spotlight.set')}
                    </button>
                </span>
              )}
              {canAct && (
                <span className="person-actions">
                  <button
                      className="linkish"
                      disabled={busy === `spot:${p.identity}`}
                      onClick={() =>
                        run(`spot:${p.identity}`, () => hostCall(token, 'spotlight', { identity: spotlight === p.identity ? null : p.identity }))
                      }
                    >
                      {spotlight === p.identity ? t('spotlight.remove') : t('spotlight.set')}
                    </button>
                  {hand > 0 && (
                    <button
                      className="linkish"
                      disabled={busy === `hand:${p.identity}`}
                      onClick={() => run(`hand:${p.identity}`, () => hostCall(token, 'lower-hand', { identity: p.identity }))}
                    >
                      {t('controls.lowerHand')}
                    </button>
                  )}
                  {isOwner && !pHost && (
                    <button
                      className="linkish"
                      disabled={busy === `co:${p.identity}`}
                      onClick={() =>
                        run(
                          `co:${p.identity}`,
                          () => hostCall(token, 'cohost', { identity: p.identity, on: !pCo }),
                          pCo ? t('people.noLongerCohost', { name }) : t('people.nowCohost', { name }),
                        )
                      }
                    >
                      {pCo ? t('people.removeCohost') : t('people.makeCohost')}
                    </button>
                  )}
                  {!micOn && (
                    <button
                      className="linkish"
                      disabled={busy === `ask:${p.identity}`}
                      onClick={() => run(`ask:${p.identity}`, () => hostCall(token, 'ask-unmute', { identity: p.identity }), t('askUnmute.sent', { name }))}
                    >
                      {t('askUnmute.ask')}
                    </button>
                  )}
                  {micOn && mic?.trackSid && (
                    <button
                      className="linkish"
                      disabled={busy === `mute:${p.identity}`}
                      onClick={() => run(`mute:${p.identity}`, () => hostCall(token, 'mute', { identity: p.identity, trackSid: mic.trackSid }))}
                    >
                      {t('controls.mute')}
                    </button>
                  )}
                  {confirmRemove === p.identity ? (
                    <>
                      <button
                        className="linkish danger-text"
                        disabled={busy === `remove:${p.identity}`}
                        onClick={() =>
                          run(`remove:${p.identity}`, () => hostCall(token, 'remove', { identity: p.identity }), t('people.removed', { name })).then(() =>
                            setConfirmRemove(null),
                          )
                        }
                      >
                        {t('people.confirm')}
                      </button>
                      <button className="linkish" onClick={() => setConfirmRemove(null)}>
                        {t('common.cancel')}
                      </button>
                    </>
                  ) : (
                    <button className="linkish" onClick={() => setConfirmRemove(p.identity)}>
                      {t('people.remove')}
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {isHost && talkTime && <TalkTime snapshot={talkTime} />}
    </aside>
  );
}

function RenameSelf({ token, current }: { token: string; current: string }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!editing)
    return (
      <button
        className="linkish rename"
        onClick={() => {
          setDraft(current);
          setError('');
          setEditing(true);
        }}
      >
        {t('people.rename')}
      </button>
    );
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = draft.trim();
    if (!name || name === current) return setEditing(false);
    setBusy(true);
    setError('');
    try {
      await apiCall(token, 'me/name', { name });
      prefs.set('name', name); // remembered for next time
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="rename-form" onSubmit={save}>
      <input autoFocus value={draft} maxLength={40} onChange={(e) => setDraft(e.target.value)} aria-label={t('prejoin.yourName')} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} />
      <button className="btn primary small" type="submit" disabled={busy || !draft.trim()}>
        {t('people.save')}
      </button>
      {error && <span className="error small">{error}</span>}
    </form>
  );
}

function TalkTime({ snapshot }: { snapshot: () => TalkRow[] }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<TalkRow[]>(snapshot);
  useEffect(() => {
    const id = setInterval(() => setRows(snapshot()), 2000);
    return () => clearInterval(id);
  }, [snapshot]);
  return (
    <details className="talk-time">
      <summary>
        {t('talkTime.title')} <span className="muted small">· {t('talkTime.hint')}</span>
      </summary>
      {rows.length === 0 ? (
        <p className="muted small">{t('talkTime.empty')}</p>
      ) : (
        <ul>
          {rows.map((r) => (
            <li key={r.identity}>
              <span className="tt-name">{r.name}</span>
              <span className="tt-bar" aria-hidden>
                <span style={{ width: `${Math.max(3, Math.round(r.share * 100))}%` }} />
              </span>
              <span className="tt-num">
                {Math.round(r.share * 100)}% · {formatDuration(r.ms)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
