import { e2eeSupported, generateKey, rememberKey } from '../e2ee';
import { FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createRoomCode, navigate, parseRoomInput, prefs } from '../lib';
import { downloadIcs } from '../calendar';
import { Logo, PlusIcon } from './Icons';
import LanguagePicker from './LanguagePicker';
import { isIosSafari, isStandalone, useInstallPrompt } from '../pwa';
import Schedule, { InviteCard, Scheduled, forgetScheduled, loadScheduled, toInvite } from './Schedule';

type View = { kind: 'home' } | { kind: 'schedule' } | { kind: 'invite'; meeting: Scheduled };

export default function Home() {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>({ kind: 'home' });
  const [upcoming, setUpcoming] = useState<Scheduled[]>(loadScheduled);
  const pwa = useInstallPrompt();
  const [encrypted, setEncrypted] = useState(() => prefs.get('e2ee-default') === 'on');
  const [iosHint, setIosHint] = useState(false);

  // App shortcuts (long-press the installed icon): /?action=new and /?action=schedule
  useEffect(() => {
    const action = new URLSearchParams(location.search).get('action');
    if (!action) return;
    history.replaceState(null, '', '/');
    if (action === 'new') startNew();
    else if (action === 'schedule') setView({ kind: 'schedule' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startNew() {
    setBusy(true);
    setError('');
    try {
      if (encrypted) {
        const room = await createRoomCode({ e2ee: true });
        const key = generateKey();
        rememberKey(room, key);
        navigate(`/${room}#key=${key}`);
      } else navigate(`/${await createRoomCode()}`);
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
        <div className="topbar-right">
          {pwa.canInstall && (
            <button className="btn ghost small" onClick={pwa.install}>
              {t('pwa.install')}
            </button>
          )}
          {!pwa.canInstall && isIosSafari() && !isStandalone() && (
            <button className="btn ghost small" onClick={() => setIosHint((v) => !v)} aria-expanded={iosHint}>
              {t('pwa.install')}
            </button>
          )}
          <LanguagePicker />
        </div>
      </header>
      {iosHint && <p className="install-hint" role="note">{t('pwa.iosHint')}</p>}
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
            {e2eeSupported() && (
              <label className="check e2ee-toggle">
                <input
                  type="checkbox"
                  checked={encrypted}
                  onChange={(e) => {
                    setEncrypted(e.target.checked);
                    prefs.set('e2ee-default', e.target.checked ? 'on' : 'off');
                  }}
                />
                🔒 {t('e2ee.option')} <small className="muted">{t('e2ee.optionHint')}</small>
              </label>
            )}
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
                <button className={`btn small ${live ? 'primary' : 'ghost'}`} onClick={() => navigate(`/${m.room}${m.key ? `#key=${m.key}` : ''}`)}>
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
