// Small helpers shared across screens: API calls, routing, local prefs.

export type JoinChoices = {
  name: string;
  audioEnabled: boolean;
  videoEnabled: boolean;
  audioDeviceId?: string;
  videoDeviceId?: string;
};

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
  return body as T;
}

/** Starts a meeting. The host key that makes you its host is remembered on this device. */
export async function createRoomCode(): Promise<string> {
  const { room, hostKey } = await json<{ room: string; hostKey: string }>(await fetch('/api/new-room'));
  prefs.set(`host:${room}`, hostKey);
  return room;
}

export async function fetchToken(room: string, name: string): Promise<{ token: string; host: boolean }> {
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ room, name, hostKey: prefs.get(`host:${room}`) || undefined }),
  });
  return json<{ token: string; host: boolean }>(res);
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

export function meetingLink(room: string) {
  return `${location.origin}/${room}`;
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
