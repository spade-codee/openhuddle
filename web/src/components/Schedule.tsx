// Schedule a meeting for later: creates the meeting now, pre-sets its security on the server,
// and hands back a calendar invite. Scheduled meetings are remembered on this device.
import { FormEvent, useMemo, useState } from 'react';
import { MeetingInvite, downloadIcs, googleCalendarUrl, inviteText, outlookCalendarUrl } from '../calendar';
import { createRoomCode, meetingLink, navigate, prefs } from '../lib';

export type Scheduled = { room: string; title: string; startsAt: number; minutes: number; passcode: string | null };

export function loadScheduled(): Scheduled[] {
  try {
    const all = JSON.parse(prefs.get('scheduled') || '[]') as Scheduled[];
    // keep anything that hasn't finished more than a day ago
    return all.filter((m) => m.startsAt + m.minutes * 60_000 > Date.now() - 24 * 3600e3).sort((a, b) => a.startsAt - b.startsAt);
  } catch {
    return [];
  }
}

function saveScheduled(list: Scheduled[]) {
  prefs.set('scheduled', JSON.stringify(list.slice(-50)));
}

export function forgetScheduled(room: string) {
  saveScheduled(loadScheduled().filter((m) => m.room !== room));
}

function randomPasscode() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(8)), (n) => a[n % a.length]).join('');
}

/** yyyy-mm-dd and hh:mm for <input type=date/time>, in local time, rounded up to the next half hour. */
function defaultStart() {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

export function toInvite(m: Scheduled): MeetingInvite {
  return {
    title: m.title,
    start: new Date(m.startsAt),
    minutes: m.minutes,
    link: meetingLink(m.room, m.passcode),
    room: m.room,
    passcode: m.passcode,
    host: prefs.get('name') || undefined,
  };
}

export default function Schedule({ onDone }: { onDone: () => void }) {
  const init = useMemo(defaultStart, []);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(init.date);
  const [time, setTime] = useState(init.time);
  const [minutes, setMinutes] = useState(30);
  const [usePasscode, setUsePasscode] = useState(true);
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState<Scheduled | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const start = new Date(`${date}T${time}`);
    if (Number.isNaN(start.getTime())) return setError('Pick a date and time.');
    if (start.getTime() < Date.now() - 5 * 60_000) return setError('That time has already passed.');
    setBusy(true);
    setError('');
    try {
      const room = await createRoomCode(); // also remembers the host key on this device
      const passcode = usePasscode ? randomPasscode() : null;
      const res = await fetch('/api/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room, hostKey: prefs.get(`host:${room}`), startsAt: start.getTime(), passcode, waitingRoom }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Couldn't schedule the meeting.");
      const m: Scheduled = { room, title: title.trim() || 'OpenHuddle meeting', startsAt: start.getTime(), minutes, passcode };
      saveScheduled([...loadScheduled(), m]);
      if (passcode) prefs.set(`pwd:${room}`, passcode);
      setMade(m);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (made) return <InviteCard meeting={made} onDone={onDone} />;

  return (
    <form className="card schedule" onSubmit={submit}>
      <h2>Schedule a meeting</h2>
      <label className="field">
        <span>Title</span>
        <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="OpenHuddle meeting" autoFocus />
      </label>
      <div className="field-row">
        <label className="field">
          <span>Date</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label className="field">
          <span>Time</span>
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
        </label>
        <label className="field">
          <span>Length</span>
          <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {[15, 30, 45, 60, 90, 120, 180].map((n) => (
              <option key={n} value={n}>
                {n < 60 ? `${n} min` : `${n / 60} h${n % 60 ? ` ${n % 60} min` : ''}`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={usePasscode} onChange={(e) => setUsePasscode(e.target.checked)} />
        Require a passcode <small className="muted">(included in the invite link)</small>
      </label>
      <label className="check">
        <input type="checkbox" checked={waitingRoom} onChange={(e) => setWaitingRoom(e.target.checked)} />
        Waiting room <small className="muted">(you admit each person)</small>
      </label>
      <p className="muted small">
        Times are in your time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). You'll be the host when you join from this
        browser.
      </p>
      {error && <p className="error">{error}</p>}
      <div className="row left">
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'Scheduling…' : 'Schedule'}
        </button>
        <button className="btn ghost" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function InviteCard({ meeting, onDone }: { meeting: Scheduled; onDone: () => void }) {
  const invite = toInvite(meeting);
  const [copied, setCopied] = useState('');
  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(''), 1800);
    } catch {
      prompt('Copy this:', text);
    }
  };
  return (
    <div className="card schedule">
      <h2>Meeting scheduled</h2>
      <pre className="invite">{inviteText(invite)}</pre>
      <div className="row left wrap">
        <button className="btn primary" onClick={() => copy('invite', inviteText(invite))}>
          {copied === 'invite' ? 'Copied!' : 'Copy invitation'}
        </button>
        <button className="btn ghost" onClick={() => copy('link', invite.link)}>
          {copied === 'link' ? 'Copied!' : 'Copy link'}
        </button>
      </div>
      <div className="row left wrap cal-links">
        <span className="muted">Add to calendar:</span>
        <a href={googleCalendarUrl(invite)} target="_blank" rel="noreferrer">
          Google
        </a>
        <a href={outlookCalendarUrl(invite)} target="_blank" rel="noreferrer">
          Outlook
        </a>
        <button className="linkish accent" onClick={() => downloadIcs(invite)}>
          Apple / other (.ics)
        </button>
      </div>
      <div className="row left">
        <button className="btn ghost" onClick={() => navigate(`/${meeting.room}`)}>
          Start now
        </button>
        <button className="linkish" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}
