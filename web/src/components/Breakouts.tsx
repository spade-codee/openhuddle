// Breakout rooms.
// - BreakoutPanel: host/co-host sets up rooms, assigns people, opens, broadcasts and closes.
// - useBreakoutFlow: everyone else — the "you've been assigned" prompt, the in-room banner,
//   host broadcasts, and the closing countdown that brings people back.
import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDataChannel, useLocalParticipant, useParticipantAttribute, useParticipants } from '@livekit/components-react';
import { apiCall, colorFor, hostCall, initials, isHostMetadata } from '../lib';

export type BreakoutInfo = { id: string; name: string; closeAt: number | null };
type Setup = { rooms: { id: string; name: string }[]; assign: Record<string, string>; open: boolean; closeAt: number | null; counts?: Record<string, number> };
export type GoTo = (next: { token: string; breakout: BreakoutInfo | null }) => void;

const POLL_MS = 4000;

// ---------------------------------------------------------------------------------------------
// Host panel
// ---------------------------------------------------------------------------------------------

export function BreakoutPanel({ mainToken, goTo, onClose }: { mainToken: string; goTo: GoTo; onClose: () => void }) {
  const { t } = useTranslation();
  const participants = useParticipants();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [count, setCount] = useState(2);
  const [names, setNames] = useState<string[]>([]);
  const [assign, setAssign] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [now, setNow] = useState(Date.now());

  // People who can be sent to rooms: everyone except hosts/co-hosts.
  const guests = useMemo(
    () => participants.filter((p) => !isHostMetadata(p.metadata) && !p.attributes?.cohost),
    [participants],
  );

  const load = useCallback(async () => {
    try {
      const s = await hostCall<Setup>(mainToken, 'breakouts');
      setSetup(s);
      if (!dirty && s.rooms.length) {
        setCount(s.rooms.length);
        setNames(s.rooms.map((r) => r.name));
        setAssign(s.assign);
      }
    } catch {
      /* next poll */
    }
  }, [mainToken, dirty]);

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!setup?.closeAt) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [setup?.closeAt]);

  const roomIds = Array.from({ length: count }, (_, i) => `b${i + 1}`);
  const roomName = (i: number) => names[i]?.trim() || t('breakouts.roomN', { n: i + 1 });

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setNote('');
    try {
      await fn();
      if (done) setNote(done);
      await load();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  function autoAssign() {
    // Shuffle, then deal people out like cards so rooms stay even.
    const shuffled = [...guests].sort(() => Math.random() - 0.5);
    const next: Record<string, string> = {};
    shuffled.forEach((p, i) => (next[p.identity] = roomIds[i % roomIds.length]));
    setAssign(next);
    setDirty(true);
  }

  const save = () =>
    hostCall(mainToken, 'breakouts', {
      rooms: roomIds.map((_, i) => ({ name: roomName(i) })),
      assign: Object.fromEntries(Object.entries(assign).filter(([, id]) => roomIds.includes(id))),
    }).then(() => setDirty(false));

  const open = !!setup?.open;
  const closing = open && setup?.closeAt ? Math.max(0, Math.ceil((setup.closeAt - now) / 1000)) : null;
  const unassigned = guests.filter((p) => !assign[p.identity]).length;

  return (
    <aside className="side-panel breakouts" aria-label={t('controls.breakouts')}>
      <div className="chat-head">
        <strong>{t('controls.breakouts')}</strong>
        <button className="linkish" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>

      <div className="bo-scroll">
        {!open && (
          <div className="bo-setup">
            <label className="field">
              <span>{t('breakouts.count')}</span>
              <select
                value={count}
                onChange={(e) => {
                  setCount(Number(e.target.value));
                  setDirty(true);
                }}
              >
                {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn ghost small" onClick={autoAssign} disabled={!guests.length}>
              🔀 {t('breakouts.auto')}
            </button>
          </div>
        )}

        {roomIds.map((id, i) => {
          const members = guests.filter((p) => assign[p.identity] === id);
          return (
            <div key={id} className="bo-room">
              <div className="bo-room-head">
                {open ? (
                  <strong>{roomName(i)}</strong>
                ) : (
                  <input
                    aria-label={t('breakouts.nameOf', { n: i + 1 })}
                    value={names[i] ?? ''}
                    placeholder={t('breakouts.roomN', { n: i + 1 })}
                    maxLength={40}
                    onChange={(e) => {
                      const n = [...names];
                      n[i] = e.target.value;
                      setNames(n);
                      setDirty(true);
                    }}
                  />
                )}
                {open && (
                  <>
                    <span className="muted small">{setup?.counts?.[id] ?? 0} in room</span>
                    <button
                      className="btn ghost small"
                      disabled={busy === `visit:${id}`}
                      onClick={() =>
                        run(`visit:${id}`, async () => {
                          const t = await apiCall<{ token: string; breakout: BreakoutInfo }>(mainToken, 'me/breakout-token', { id });
                          goTo({ token: t.token, breakout: t.breakout });
                        })
                      }
                    >
                      {t('common.join')}
                    </button>
                  </>
                )}
              </div>
              <div className="bo-members">
                {members.length === 0 && <span className="muted small">{t('breakouts.nobody')}</span>}
                {members.map((p) => (
                  <span key={p.identity} className="bo-chip" title={p.name || p.identity}>
                    <span className="mini-avatar" style={{ background: colorFor(p.identity) }}>
                      {initials(p.name || p.identity)}
                    </span>
                    {(p.name || p.identity).split(' ')[0]}
                  </span>
                ))}
              </div>
            </div>
          );
        })}

        <details className="bo-assign" open={!open && guests.length > 0 && guests.length <= 12}>
          <summary>
            {t('breakouts.assign')} {unassigned > 0 && <span className="muted">{t('breakouts.unassigned', { count: unassigned })}</span>}
          </summary>
          <ul>
            {guests.map((p) => (
              <li key={p.identity}>
                <span className="mini-avatar" style={{ background: colorFor(p.identity) }}>
                  {initials(p.name || p.identity)}
                </span>
                <span className="person-name">{p.name || p.identity}</span>
                <select
                  aria-label={t('breakouts.roomFor', { name: p.name || p.identity })}
                  value={assign[p.identity] || ''}
                  onChange={(e) => {
                    setAssign({ ...assign, [p.identity]: e.target.value });
                    setDirty(true);
                  }}
                >
                  <option value="">{t('breakouts.main')}</option>
                  {roomIds.map((id, i) => (
                    <option key={id} value={id}>
                      {roomName(i)}
                    </option>
                  ))}
                </select>
              </li>
            ))}
            {guests.length === 0 && <li className="muted small">{t('breakouts.noGuests')}</li>}
          </ul>
        </details>
      </div>

      {note && <p className="panel-note">{note}</p>}

      <div className="bo-actions">
        {!open && (
          <button
            className="btn primary"
            disabled={busy === 'open' || count < 1}
            onClick={() =>
              run('open', async () => {
                await save();
                await hostCall(mainToken, 'breakouts/open', {});
              }, t('breakouts.opened'))
            }
          >
            {t('breakouts.open', { count })}
          </button>
        )}
        {open && (
          <>
            {dirty && (
              <button className="btn ghost small" disabled={busy === 'save'} onClick={() => run('save', save, t('breakouts.changesSent'))}>
                {t('breakouts.apply')}
              </button>
            )}
            <form
              className="bo-broadcast"
              onSubmit={(e) => {
                e.preventDefault();
                if (msg.trim()) run('bc', () => hostCall(mainToken, 'breakouts/broadcast', { text: msg }).then(() => setMsg('')), t('breakouts.broadcastSent'));
              }}
            >
              <input value={msg} maxLength={300} placeholder={t('breakouts.broadcast')} onChange={(e) => setMsg(e.target.value)} aria-label={t('breakouts.broadcast')} />
              <button className="btn ghost small" type="submit" disabled={!msg.trim() || busy === 'bc'}>
                📣 Send
              </button>
            </form>
            <button
              className="btn danger"
              disabled={busy === 'close' || closing !== null}
              onClick={() => run('close', () => hostCall(mainToken, 'breakouts/close', { seconds: 60 }), t('breakouts.closeIn60'))}
            >
              {closing !== null ? t('breakouts.closingIn', { s: closing }) : t('breakouts.closeAll')}
            </button>
          </>
        )}
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------------------------
// Participant flow
// ---------------------------------------------------------------------------------------------

type Prompt = { id: string; name: string; until: number };
const decoder = new TextDecoder();
const AUTO_JOIN_S = 10;

export function useBreakoutFlow(opts: {
  mainToken: string;
  breakout: BreakoutInfo | null;
  goTo: GoTo;
  notify: (text: string, ms?: number) => void;
}) {
  const { t } = useTranslation();
  const { mainToken, breakout, goTo, notify } = opts;
  const { localParticipant } = useLocalParticipant();
  const assigned = useParticipantAttribute('breakout', { participant: localParticipant }) || '';
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [closeAt, setCloseAt] = useState<number | null>(breakout?.closeAt ?? null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const dismissed = useRef<string>('');

  const join = useCallback(
    async (id: string) => {
      setError('');
      try {
        const t = await apiCall<{ token: string; breakout: BreakoutInfo }>(mainToken, 'me/breakout-token', { id });
        setPrompt(null);
        goTo({ token: t.token, breakout: t.breakout });
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [mainToken, goTo],
  );

  const backToMain = useCallback(() => goTo({ token: mainToken, breakout: null }), [goTo, mainToken]);

  // In the main room: the host assigned us somewhere → ask, then auto-join.
  useEffect(() => {
    if (breakout || !assigned || dismissed.current === assigned) {
      if (!assigned) setPrompt(null);
      return;
    }
    let cancelled = false;
    apiCall<{ id: string | null; name: string | null; open: boolean }>(mainToken, 'me/breakout')
      .then((b) => {
        if (!cancelled && b.open && b.id) setPrompt({ id: b.id, name: b.name || 'a breakout room', until: Date.now() + AUTO_JOIN_S * 1000 });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [assigned, breakout, mainToken]);

  // Inside a breakout room: messages from the host.
  useDataChannel('breakout', (msg) => {
    try {
      const m = JSON.parse(decoder.decode(msg.payload));
      if (m.type === 'broadcast' && typeof m.text === 'string') notify(`📣 ${m.from || t('people.host')}: ${m.text.slice(0, 300)}`, 12000);
      if (m.type === 'closing' && typeof m.closeAt === 'number') {
        setCloseAt(m.closeAt);
        notify(t('breakouts.closingNotice'), 6000);
      }
    } catch {
      /* ignore malformed */
    }
  });

  // Ticking clock for countdowns.
  useEffect(() => {
    if (!prompt && !closeAt) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [prompt, closeAt]);

  // Auto-join after the prompt's countdown; auto-return when rooms close.
  useEffect(() => {
    if (prompt && now >= prompt.until) join(prompt.id);
  }, [prompt, now, join]);
  useEffect(() => {
    if (breakout && closeAt && now >= closeAt) backToMain();
  }, [breakout, closeAt, now, backToMain]);

  const ui = (
    <>
      {prompt && !breakout && (
        <div className="bo-prompt" role="alertdialog" aria-label={t('breakouts.invitation')}>
          <div>
            <strong>{t('breakouts.assigned', { name: prompt.name })}</strong>
            <span className="muted small">{t('breakouts.joiningIn', { s: Math.max(0, Math.ceil((prompt.until - now) / 1000)) })}</span>
          </div>
          <button className="btn primary small" onClick={() => join(prompt.id)}>
            {t('prejoin.joinNow')}
          </button>
          <button
            className="linkish"
            onClick={() => {
              dismissed.current = assigned;
              setPrompt(null);
            }}
          >
            {t('breakouts.later')}
          </button>
        </div>
      )}
      {!prompt && !breakout && assigned && dismissed.current === assigned && (
        <button className="bo-pill" onClick={() => join(assigned)}>
          {t('breakouts.joinYours')}
        </button>
      )}
      {breakout && (
        <div className="bo-banner" role="status">
          <span>
            {t('breakouts.inRoom')} · <strong>{breakout.name}</strong>
            {closeAt && <> · {t('breakouts.closesIn', { s: Math.max(0, Math.ceil((closeAt - now) / 1000)) })}</>}
          </span>
          <button className="btn ghost small" onClick={backToMain}>
            {t('breakouts.return')}
          </button>
        </div>
      )}
      {error && <div className="toast">{error}</div>}
    </>
  );

  return { ui };
}
