// i18next's shared instance (set up in i18n.ts); imported directly to avoid a circular import.
import i18next from 'i18next';
// Small helpers shared across screens: API calls, routing, local prefs.

export type JoinChoices = {
  name: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
  audioDeviceId?: string;
  videoDeviceId?: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: Record<string, unknown>,
  ) {
    super(message);
  }
}

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (body as { error?: string }).error || (res.status >= 500 ? i18next.t('common.serverUnreachable') : i18next.t('common.requestFailed', { status: res.status }));
    throw new ApiError(msg, res.status, body as Record<string, unknown>);
  }
  return body as T;
}

/** Starts a meeting. The host key that makes you its host is remembered on this device. */
export async function createRoomCode(opts: { e2ee?: boolean } = {}): Promise<string> {
  const { room, hostKey } = await json<{ room: string; hostKey: string }>(await fetch(`/api/new-room${opts.e2ee ? '?e2ee=1' : ''}`));
  prefs.set(`host:${room}`, hostKey);
  return room;
}

export type TokenResult = { kind: 'ok'; token: string; host: boolean; e2ee: boolean } | { kind: 'waiting'; requestId: string };

/** Throws ApiError; `err.body.needsPasscode` means ask for (or re-ask for) the passcode. */
export async function fetchToken(room: string, name: string, passcode?: string): Promise<TokenResult> {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ room, name, hostKey: prefs.get(`host:${room}`) || undefined, passcode: passcode || undefined }),
  });
  const body = await json<{ token?: string; host?: boolean; waiting?: boolean; requestId?: string; e2ee?: boolean }>(res);
  if (body.waiting && body.requestId) return { kind: 'waiting', requestId: body.requestId };
  return { kind: 'ok', token: body.token!, host: !!body.host, e2ee: !!body.e2ee };
}

export type LobbyStatus = { status: 'waiting' } | { status: 'denied' } | { status: 'admitted'; token: string; host: boolean; e2ee?: boolean };

export async function pollLobby(requestId: string): Promise<LobbyStatus> {
  return json<LobbyStatus>(await fetch(`/api/lobby/${encodeURIComponent(requestId)}`));
}

export function cancelLobby(requestId: string) {
  // keepalive so it still goes out if the tab is closing
  fetch(`/api/lobby/${encodeURIComponent(requestId)}`, { method: 'DELETE', keepalive: true }).catch(() => {});
}

/** Passcode embedded in an invite link (?pwd=...). */
export function passcodeFromUrl(): string {
  try {
    return new URLSearchParams(location.search).get('pwd') || '';
  } catch {
    return '';
  }
}

/** Authenticated call with your meeting token (e.g. 'me/hand', 'host/mute'). */
export async function apiCall<T = unknown>(token: string, path: string, body?: object): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return json<T>(res);
}

/** Host-only actions. The server checks the token says you're the host of this room. */
export const hostCall = <T = unknown>(token: string, action: string, body?: object) => apiCall<T>(token, `host/${action}`, body);

/** Raised-hand attribute holds the time the hand went up ('' when lowered). */
export const handRaisedAt = (attributes?: Readonly<Record<string, string>>) => Number(attributes?.hand || 0);

/** Host flag comes from token metadata, which only the server can set. */
export function isHostMetadata(metadata?: string) {
  try {
    return !!JSON.parse(metadata || '{}')?.host;
  } catch {
    return false;
  }
}

/** LiveKit URL: from the server config, otherwise same host on port 7880. */
export async function livekitUrl(): Promise<string> {
  try {
    const { livekitUrl } = await json<{ livekitUrl: string | null }>(await fetch('/api/config'));
    if (livekitUrl) return livekitUrl;
  } catch {
    /* fall through */
  }
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.hostname}:7880`;
}

/** Accepts a bare code ("abc-defg-hij") or a full meeting link. */
export function parseRoomInput(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  try {
    if (/^https?:\/\//i.test(s)) s = new URL(s).pathname;
  } catch {
    return null;
  }
  s = s.replace(/^\/+|\/+$/g, '').toLowerCase().replace(/\s+/g, '-');
  return /^[a-z0-9][a-z0-9-]{2,63}$/.test(s) ? s : null;
}

export function roomFromPath(): string | null {
  const p = location.pathname.replace(/^\/+|\/+$/g, '');
  return p ? parseRoomInput(p) : null;
}

export function navigate(path: string) {
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}

/** Invite link. An end-to-end encryption key goes in the #fragment, which is never sent to a server. */
export function meetingLink(room: string, passcode?: string | null, key?: string | null) {
  return `${location.origin}/${room}${passcode ? `?pwd=${encodeURIComponent(passcode)}` : ''}${key ? `#key=${key}` : ''}`;
}

// localStorage can throw (private mode, some embedded contexts) — never let it break the app.
export const prefs = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`openhuddle:${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(`openhuddle:${key}`, value);
    } catch {
      /* ignore */
    }
  },
};

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** Stable pleasant color per participant for avatar backgrounds. */
export function colorFor(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 45% 38%)`;
}

/** True inside the OpenHuddle desktop app (it tags its user agent). */
export const inDesktopApp = typeof navigator !== 'undefined' && /OpenHuddleDesktop\//.test(navigator.userAgent);

/** Only offer "Open in desktop app" on computers, not phones/tablets. */
export const onDesktopOS =
  typeof navigator !== 'undefined' && !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));

export function desktopLink(room: string, passcode?: string | null, key?: string | null) {
  const q = new URLSearchParams({ server: location.origin });
  if (passcode) q.set('pwd', passcode);
  if (key) q.set('key', key);
  return `openhuddle://join/${room}?${q}`;
}
