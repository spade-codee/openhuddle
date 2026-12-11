import { FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createRoomCode, navigate, parseRoomInput } from '../lib';
import { downloadIcs } from '../calendar';
import { Logo, PlusIcon } from './Icons';
import LanguagePicker from './LanguagePicker';
import Schedule, { InviteCard, Scheduled, forgetScheduled, loadScheduled, toInvite } from './Schedule';

type View = { kind: 'home' } | { kind: 'schedule' } | { kind: 'invite'; meeting: Scheduled };

export default function Home() {
  const { t } = useTranslation();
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
      setError((e as Error).message || t('common.serverUnreachable'));
      setBusy(false);
    }
  }

  function join(e: FormEvent) {
    e.preventDefault();
    const room = parseRoomInput(code);
    if (!room) return setError(t('home.badCode'));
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
        <LanguagePicker />
      </header>
      <main className="home-main">
        {view.kind === 'schedule' && <Schedule onDone={back} />}
        {view.kind === 'invite' && <InviteCard meeting={view.meeting} onDone={back} />}
        {view.kind === 'home' && (
          <>
            <h1>{t('home.title')}</h1>
            <p className="lede">{t('home.lede')}</p>

            <div className="home-actions">
              <button className="btn primary big" onClick={startNew} disabled={busy}>
                <PlusIcon /> {busy ? t('home.starting') : t('home.newMeeting')}
              </button>
              <button className="btn ghost big" onClick={() => setView({ kind: 'schedule' })}>
                {t('home.schedule')}
              </button>
              <form className="join-form" onSubmit={join}>
                <input
                  aria-label={t('home.codeLabel')}
                  placeholder={t('home.codePlaceholder')}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value);
                    setError('');
                  }}
                />
                <button className="btn ghost" type="submit" disabled={!code.trim()}>
                  {t('home.join')}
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
  const { t, i18n } = useTranslation();
  const now = Date.now();
  return (
    <section className="upcoming" aria-label={t('home.upcomingLabel')}>
      <h2>{t('home.upcoming')}</h2>
      <ul>
        {list.map((m) => {
          const live = m.startsAt - 10 * 60_000 <= now && now <= m.startsAt + m.minutes * 60_000;
          const day = new Date(m.startsAt).toLocaleDateString(i18n.language, { weekday: 'short', month: 'short', day: 'numeric' });
          const at = new Date(m.startsAt).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });
          return (
            <li key={m.room} className={live ? 'live' : ''}>
              <div className="when">
                <strong>{at}</strong>
                <span className="muted">{day}</span>
              </div>
              <div className="what">
                <span className="title">{m.title}</span>
                <span className="muted small">
                  {t('common.minutes', { count: m.minutes })} · <code>{m.room}</code>
                </span>
              </div>
              <div className="actions">
                <button className={`btn small ${live ? 'primary' : 'ghost'}`} onClick={() => navigate(`/${m.room}`)}>
                  {t('home.start')}
                </button>
                <button className="linkish" onClick={() => onOpen(m)}>
                  {t('home.invite')}
                </button>
                <button className="linkish" onClick={() => downloadIcs(toInvite(m))} title={t('home.downloadIcs')}>
                  .ics
                </button>
                <button
                  className="linkish"
                  onClick={() => {
                    forgetScheduled(m.room);
                    onChange(loadScheduled());
                  }}
                  title={t('home.removeTitle')}
                  aria-label={t('home.removeLabel', { title: m.title })}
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
