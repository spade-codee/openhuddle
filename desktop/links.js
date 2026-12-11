// Pure helpers (no Electron imports) so they can be unit-tested with plain Node.
const PROTOCOL = 'openhuddle';
const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
const PASSCODE_RE = /^[A-Za-z0-9]{4,20}$/;

/** Turns what the user typed ("meet.example.com", "localhost:3000") into an origin, or null. */
function normalizeUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  // Any other explicit scheme (ftp://, file://, javascript:…) is rejected outright.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^https?:\/\//i.test(s)) return null;
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) && !/^https?:/i.test(s) && !/^(localhost|\[::1\])/i.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) s = (/^(localhost|127\.|\[::1\])/.test(s) ? 'http://' : 'https://') + s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Parses openhuddle://join/<room>?server=…&pwd=…&key=… (also accepts openhuddle://<room>). */
function parseDeepLink(raw) {
  if (typeof raw !== 'string' || raw.length > 2048 || raw.includes('..')) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== `${PROTOCOL}:`) return null;
    const parts = [u.hostname, ...u.pathname.split('/')].filter(Boolean);
    const room = (parts[0] === 'join' ? parts[1] : parts[0] || '').toLowerCase();
    if (!ROOM_RE.test(room)) return null;
    const pwd = u.searchParams.get('pwd');
    const server = normalizeUrl(u.searchParams.get('server') || '');
    const key = u.searchParams.get('key');
    return { room, pwd: pwd && PASSCODE_RE.test(pwd) ? pwd : null, server, key: key && KEY_RE.test(key) ? key : null };
  } catch {
    return null;
  }
}

// End-to-end encryption key (base64url); it ends up in the page's #fragment, never sent to a server.
const KEY_RE = /^[A-Za-z0-9_-]{20,128}$/;

module.exports = { PROTOCOL, normalizeUrl, parseDeepLink };
