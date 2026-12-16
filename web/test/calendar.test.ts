import { describe, expect, it } from 'vitest';
import { buildIcs, googleCalendarUrl, icsDate, icsEscape, icsFold, inviteText, outlookCalendarUrl } from '../src/calendar';

const BS = String.fromCharCode(92); // a single backslash

const m = {
  title: 'Q4 planning; budget, hiring\\ & roadmap',
  start: new Date(Date.UTC(2026, 11, 15, 14, 30)),
  minutes: 45,
  link: 'https://meet.example.com/abc-defg-hij?pwd=Meet2026',
  room: 'abc-defg-hij',
  passcode: 'Meet2026',
  host: 'Michael',
};

describe('ics helpers', () => {
  it('formats UTC dates', () => {
    expect(icsDate(m.start)).toBe('20261215T143000Z');
  });
  it('escapes special characters', () => {
    expect(icsEscape('a;b,c\\d\ne')).toBe('a' + BS + ';b' + BS + ',c' + BS + BS + 'd' + BS + 'ne');
  });
  it('folds long lines at 75 octets without splitting characters', () => {
    const line = 'DESCRIPTION:' + 'é'.repeat(80);
    const folded = icsFold(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(parts.slice(1).every((p) => p.startsWith(' '))).toBe(true);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join('')).toBe(line);
  });
});

describe('buildIcs', () => {
  const ics = buildIcs(m, new Date(Date.UTC(2026, 11, 9, 12)));
  it('is a valid single-event calendar with CRLF lines', () => {
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.split('\r\n').filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1);
    expect(ics).not.toMatch(/[^\r]\n/);
  });
  it('has correct times and escaped summary', () => {
    expect(ics).toContain('DTSTART:20261215T143000Z');
    expect(ics).toContain('DTEND:20261215T151500Z');
    expect(ics).toContain('SUMMARY:Q4 planning' + BS + '; budget' + BS + ', hiring' + BS + BS + ' & roadmap');
    expect(ics).toContain('UID:abc-defg-hij-');
  });
  it('includes link, code, passcode and a 10-minute reminder', () => {
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('Passcode: Meet2026');
    expect(unfolded).toContain('Meeting code: abc-defg-hij');
    expect(unfolded).toContain('URL:https://meet.example.com/abc-defg-hij?pwd=Meet2026');
    expect(unfolded).toContain('TRIGGER:-PT10M');
  });
});

describe('links and text', () => {
  it('builds a Google Calendar template link', () => {
    const u = new URL(googleCalendarUrl(m));
    expect(u.hostname).toBe('calendar.google.com');
    expect(u.searchParams.get('dates')).toBe('20261215T143000Z/20261215T151500Z');
    expect(u.searchParams.get('text')).toBe(m.title);
    expect(u.searchParams.get('location')).toBe(m.link);
  });
  it('builds an Outlook compose link', () => {
    const u = new URL(outlookCalendarUrl(m));
    expect(u.searchParams.get('startdt')).toBe('2026-12-15T14:30:00.000Z');
    expect(u.searchParams.get('enddt')).toBe('2026-12-15T15:15:00.000Z');
  });
  it('invite text omits the passcode line when there is none', () => {
    expect(inviteText({ ...m, passcode: null }, 'UTC')).not.toContain('Passcode');
    expect(inviteText(m, 'UTC')).toContain('Michael is inviting you');
    expect(inviteText({ ...m, host: undefined }, 'UTC')).toContain("You're invited");
  });
});

import i18n from '../src/i18n';
import fr from '../src/locales/fr.json';

describe('inviteText in other languages', () => {
  it("writes the invitation in the host's language", () => {
    i18n.addResourceBundle('fr', 'translation', fr, true, true);
    const text = inviteText(
      { title: 'Revue', start: new Date(Date.UTC(2026, 11, 16, 9, 0)), minutes: 30, link: 'https://meet.example.com/abc-defg-hij', room: 'abc-defg-hij', passcode: 'Sesame42', host: 'Ada' },
      'UTC',
      'fr',
    );
    expect(text).toContain('Ada vous invite à une réunion OpenHuddle.');
    expect(text).toContain('Sujet : Revue');
    expect(text).toContain('Code secret : Sesame42');
    expect(text).toMatch(/décembre 2026/);
  });
});
