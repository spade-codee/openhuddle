import { FormEvent, useState } from 'react';
import { createRoomCode, navigate, parseRoomInput } from '../lib';
import { downloadIcs } from '../calendar';
import { Logo, PlusIcon } from './Icons';
import Schedule, { InviteCard, Scheduled, forgetScheduled, loadScheduled, toInvite } from './Schedule';

type View = { kind: 'home' } | { kind: 'schedule' } | { kind: 'invite'; meeting: Scheduled };

export default function Home() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>({ kind: 'home' });
  const [upcoming, setUpcoming] = useState<Scheduled[]>(loadScheduled);

  async function startNew() {
    setBusy(true);
    setError('');
    try {
      navigate(`/${await createRoomCode()}`);
    } catch (e) {
      setError((e as Error).message || 'Could not reach the server.');
      setBusy(false);
    }
  }

  function join(e: FormEvent) {
    e.preventDefault();
    const room = parseRoomInput(code);
    if (!room) return setError('Enter a meeting code like abc-defg-hij, or paste a meeting link.');
    navigate(`/${room}`);
  }

  const back = () => {
    setUpcoming(loadScheduled());
    setView({ kind: 'home' });
  };

  return (
    <div className="home">
      <header className="topbar">
        <button className="brand linkish plain" onClick={back}>
          <Logo /> <span>OpenHuddle</span>
        </button>
      </header>
      <main className="home-main">
        {view.kind === 'schedule' && <Schedule onDone={back} />}
        {view.kind === 'invite' && <InviteCard meeting={view.meeting} onDone={back} />}
        {view.kind === 'home' && (
          <>
            <h1>Video meetings that belong to you.</h1>
            <p className="lede">Open source, self-hosted, no account needed. Start a meeting and share the link.</p>

            <div className="home-actions">
              <button className="btn primary big" onClick={startNew} disabled={busy}>
                <PlusIcon /> {busy ? 'Starting…' : 'New meeting'}
              </button>
              <button className="btn ghost big" onClick={() => setView({ kind: 'schedule' })}>
                Schedule
              </button>
              <form className="join-form" onSubmit={join}>
                <input
                  aria-label="Meeting code or link"
                  placeholder="Enter a code or link"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setError('');
                  }}
                />
                <button className="btn ghost" type="submit" disabled={!code.trim()}>
                  Join
                </button>
              </form>
            </div>
            {error && <p className="error" role="alert">{error}</p>}

            {upcoming.length > 0 && <Upcoming list={upcoming} onOpen={(m) => setView({ kind: 'invite', meeting: m })} onChange={setUpcoming} />}
          </>
        )}
      </main>
    </div>
  );
}

function Upcoming({ list, onOpen, onChange }: { list: Scheduled[]; onOpen: (m: Scheduled) => void; onChange: (l: Scheduled[]) => void }) {
  const now = Date.now();
  return (
    <section className="upcoming" aria-label="Your scheduled meetings">
      <h2>Upcoming</h2>
      <ul>
        {list.map((m) => {
          const live = m.startsAt - 10 * 60_000 <= now && now <= m.startsAt + m.minutes * 60_000;
          const day = new Date(m.startsAt).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
          const at = new Date(m.startsAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          return (
            <li key={m.room} className={live ? 'live' : ''}>
              <div className="when">
                <strong>{at}</strong>
                <span className="muted">{day}</span>
              </div>
              <div className="what">
                <span className="title">{m.title}</span>
                <span className="muted small">
                  {m.minutes} min · <code>{m.room}</code>
                </span>
              </div>
              <div className="actions">
                <button className={`btn small ${live ? 'primary' : 'ghost'}`} onClick={() => navigate(`/${m.room}`)}>
                  Start
                </button>
                <button className="linkish" onClick={() => onOpen(m)}>
                  Invite
                </button>
                <button className="linkish" onClick={() => downloadIcs(toInvite(m))} title="Download calendar file">
                  .ics
                </button>
                <button
                  className="linkish"
                  onClick={() => {
                    forgetScheduled(m.room);
                    onChange(loadScheduled());
                  }}
                  title="Remove from this list"
                  aria-label={`Remove ${m.title} from the list`}
                >
                  ✕
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
