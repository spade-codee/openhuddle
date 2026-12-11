// Polls: hosts ask, everyone votes, results update live for all.
// The server pushes counts over LiveKit data (topic "poll"); who-voted-what is host-only and only on named polls.
import { useTranslation } from 'react-i18next';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import i18n from '../i18n';
import { useDataChannel } from '@livekit/components-react';
import { apiCall, hostCall } from '../lib';

export type Poll = {
  id: string;
  question: string;
  options: string[];
  anonymous: boolean;
  open: boolean;
  createdAt: number;
  counts: number[];
  total: number;
  myVote?: number | null;
  voters?: string[][];
};

const decoder = new TextDecoder();

/** Lives for the whole call (badge + notices even with the panel closed). */
export function usePolls(token: string, notify: (text: string, ms?: number) => void) {
  const [polls, setPolls] = useState<Poll[]>([]);
  const seen = useRef<Set<string>>(new Set());
  const [unseen, setUnseen] = useState(0);

  const merge = useCallback((incoming: Poll, fromServerPush = false) => {
    setPolls((cur) => {
      const old = cur.find((p) => p.id === incoming.id);
      // Pushes don't know your own vote; keep the one we have.
      const next = { ...old, ...incoming, myVote: incoming.myVote !== undefined ? incoming.myVote : old?.myVote ?? null };
      return old ? cur.map((p) => (p.id === incoming.id ? next : p)) : [...cur, next].sort((a, b) => a.createdAt - b.createdAt);
    });
    if (fromServerPush && !seen.current.has(incoming.id)) {
      seen.current.add(incoming.id);
      if (incoming.open) {
        notify(i18n.t('polls.newPollNotice', { question: incoming.question }), 8000);
        setUnseen((n) => n + 1);
      }
    }
  }, [notify]);

  // Polls that started before you joined.
  useEffect(() => {
    let cancelled = false;
    apiCall<{ polls: Poll[] }>(token, 'me/polls')
      .then(({ polls: list }) => {
        if (cancelled) return;
        list.forEach((p) => seen.current.add(p.id));
        setPolls(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  useDataChannel('poll', (msg) => {
    try {
      const m = JSON.parse(decoder.decode(msg.payload));
      if (m?.type === 'poll' && m.poll?.id && Array.isArray(m.poll.options)) merge(m.poll as Poll, true);
    } catch {
      /* ignore malformed */
    }
  });

  const vote = useCallback(
    async (pollId: string, option: number) => merge(await apiCall<Poll>(token, 'me/vote', { pollId, option })),
    [token, merge],
  );

  return { polls, vote, merge, unseen, markSeen: () => setUnseen(0) };
}

export type PollsState = ReturnType<typeof usePolls>;

export function PollsPanel({ token, isHost, state, onClose }: { token: string; isHost: boolean; state: PollsState; onClose: () => void }) {
  const { t } = useTranslation();
  const { polls, vote, merge } = state;
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => state.markSeen(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Hosts get voter names for named polls.
  useEffect(() => {
    if (!isHost) return;
    let cancelled = false;
    const load = () =>
      hostCall<{ polls: Poll[] }>(token, 'polls')
        .then(({ polls: list }) => !cancelled && list.forEach((p) => merge({ ...p, myVote: undefined })))
        .catch(() => {});
    load();
    const t = setInterval(load, 4000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [isHost, token, merge]);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  const newestFirst = [...polls].sort((a, b) => b.createdAt - a.createdAt);

  return (
    <aside className="side-panel polls" aria-label={t('controls.polls')}>
      <div className="chat-head">
        <strong>{t('controls.polls')}</strong>
        <button className="linkish" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
      <div className="poll-scroll">
        {isHost && !creating && (
          <button className="btn primary small" onClick={() => setCreating(true)}>
            + {t('polls.new')}
          </button>
        )}
        {isHost && creating && (
          <NewPoll
            onCancel={() => setCreating(false)}
            onCreate={(body) =>
              run('create', async () => {
                merge(await hostCall<Poll>(token, 'polls', body));
                setCreating(false);
              })
            }
            busy={busy === 'create'}
          />
        )}
        {error && <p className="error">{error}</p>}
        {newestFirst.length === 0 && !creating && (
          <p className="muted small poll-empty">{isHost ? t('polls.emptyHost') : t('polls.empty')}</p>
        )}
        {newestFirst.map((p) => {
          const voted = p.myVote !== null && p.myVote !== undefined;
          const showResults = voted || !p.open || isHost;
          return (
            <article key={p.id} className={`poll ${p.open ? '' : 'closed'}`}>
              <header>
                <strong>{p.question}</strong>
                <span className={`poll-state ${p.open ? 'open' : ''}`}>{p.open ? t('polls.live') : t('polls.closed')}</span>
              </header>
              <ol>
                {p.options.map((o, i) => {
                  const pct = p.total ? Math.round((p.counts[i] / p.total) * 100) : 0;
                  return (
                    <li key={i}>
                      <button
                        className={`poll-opt ${p.myVote === i ? 'mine' : ''}`}
                        disabled={!p.open || busy === `v:${p.id}`}
                        onClick={() => run(`v:${p.id}`, () => vote(p.id, i))}
                        aria-pressed={p.myVote === i}
                      >
                        {showResults && <span className="bar" style={{ width: `${pct}%` }} aria-hidden />}
                        <span className="label">{o}</span>
                        {showResults && (
                          <span className="pct">
                            {pct}% <small>({p.counts[i]})</small>
                          </span>
                        )}
                      </button>
                      {isHost && p.voters?.[i]?.length ? <p className="voters muted small">{p.voters[i].join(', ')}</p> : null}
                    </li>
                  );
                })}
              </ol>
              <footer className="muted small">
                {t('polls.votes', { count: p.total })} · {p.anonymous ? t('polls.anonymous') : t('polls.named')}
                {p.open && voted && ' · You can change your vote'}
                {isHost && p.open && (
                  <button className="linkish" disabled={busy === `c:${p.id}`} onClick={() => run(`c:${p.id}`, async () => merge(await hostCall<Poll>(token, `polls/${p.id}/close`, {})))}>
                    {t('polls.end')}
                  </button>
                )}
              </footer>
            </article>
          );
        })}
      </div>
    </aside>
  );
}

function NewPoll({ onCreate, onCancel, busy }: { onCreate: (b: { question: string; options: string[]; anonymous: boolean }) => void; onCancel: () => void; busy: boolean }) {
  const { t } = useTranslation();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [anonymous, setAnonymous] = useState(true);
  const filled = options.map((o) => o.trim()).filter(Boolean);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim() && filled.length >= 2) onCreate({ question: question.trim(), options: filled, anonymous });
  };
  return (
    <form className="poll-new" onSubmit={submit}>
      <input autoFocus value={question} maxLength={200} placeholder={t('polls.ask')} onChange={(e) => setQuestion(e.target.value)} aria-label={t('polls.question')} />
      {options.map((o, i) => (
        <div key={i} className="poll-new-opt">
          <input
            value={o}
            maxLength={80}
            placeholder={t('polls.answerN', { n: i + 1 })}
            aria-label={t('polls.answerN', { n: i + 1 })}
            onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))}
          />
          {options.length > 2 && (
            <button type="button" className="linkish" aria-label={t('polls.removeAnswer', { n: i + 1 })} onClick={() => setOptions(options.filter((_, j) => j !== i))}>
              ✕
            </button>
          )}
        </div>
      ))}
      {options.length < 6 && (
        <button type="button" className="linkish accent" onClick={() => setOptions([...options, ''])}>
          + {t('polls.addAnswer')}
        </button>
      )}
      <label className="check small">
        <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /> {t('polls.anonymousVoting')}
      </label>
      <div className="row left">
        <button className="btn primary small" type="submit" disabled={busy || !question.trim() || filled.length < 2}>
          {busy ? t('home.starting') : t('polls.start')}
        </button>
        <button type="button" className="linkish" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
