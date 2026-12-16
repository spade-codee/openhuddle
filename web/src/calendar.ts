// Calendar invites for scheduled meetings: .ics file, Google / Outlook links, and invite text.
import i18n from './i18n';

export type MeetingInvite = {
  title: string;
  start: Date;
  minutes: number;
  link: string;
  room: string;
  passcode?: string | null;
  host?: string;
};

const pad = (n: number) => String(n).padStart(2, '0');

/** 20261209T130000Z */
export function icsDate(d: Date) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

/** RFC 5545 TEXT escaping. */
export function icsEscape(s: string) {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Folds content lines at 75 octets (UTF-8), never splitting a character. */
export function icsFold(line: string) {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (bytes + b > limit) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

/** The invitation text, in the host's interface language unless another is given. */
export function inviteText(m: MeetingInvite, timeZone?: string, lng: string = i18n.resolvedLanguage || 'en') {
  const t = i18n.getFixedT(lng);
  const when = m.start.toLocaleString(lng, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
    ...(timeZone ? { timeZone } : {}),
  });
  return [
    m.host ? t('invite.hostInviting', { host: m.host }) : t('invite.youreInvited'),
    '',
    t('invite.topic', { title: m.title }),
    t('invite.time', { when, minutes: m.minutes }),
    '',
    t('invite.join', { link: m.link }),
    t('invite.code', { room: m.room }),
    ...(m.passcode ? [t('invite.passcode', { passcode: m.passcode })] : []),
  ].join('\n');
}

export function buildIcs(m: MeetingInvite, now = new Date()) {
  const end = new Date(m.start.getTime() + m.minutes * 60_000);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OpenHuddle//Meetings//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${m.room}-${m.start.getTime()}@openhuddle`,
    `DTSTAMP:${icsDate(now)}`,
    `DTSTART:${icsDate(m.start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(m.title)}`,
    `DESCRIPTION:${icsEscape(inviteText(m, 'UTC'))}`,
    `LOCATION:${icsEscape(m.link)}`,
    `URL:${m.link}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT10M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(m.title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(icsFold).join('\r\n') + '\r\n';
}

export function googleCalendarUrl(m: MeetingInvite) {
  const end = new Date(m.start.getTime() + m.minutes * 60_000);
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: m.title,
    dates: `${icsDate(m.start)}/${icsDate(end)}`,
    details: inviteText(m),
    location: m.link,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

export function outlookCalendarUrl(m: MeetingInvite) {
  const end = new Date(m.start.getTime() + m.minutes * 60_000);
  const q = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: m.title,
    startdt: m.start.toISOString(),
    enddt: end.toISOString(),
    body: inviteText(m),
    location: m.link,
  });
  return `https://outlook.live.com/calendar/0/deeplink/compose?${q}`;
}

export function downloadIcs(m: MeetingInvite) {
  const blob = new Blob([buildIcs(m)], { type: 'text/calendar;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${m.title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'meeting'}.ics`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
