// End-to-end encryption keys. The key travels only in the link's #fragment, which browsers never
// send to a server, and is kept in this tab's sessionStorage so a reload keeps working.
import { useEffect, useState } from 'react';
import { ExternalE2EEKeyProvider, isE2EESupported, Room, type RoomOptions } from 'livekit-client';
import E2EEWorker from 'livekit-client/e2ee-worker?worker';

export const KEY_RE = /^[A-Za-z0-9_-]{20,128}$/;

/** 256 random bits, base64url. */
export function generateKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function keyFromHash(hash: string): string | null {
  const k = new URLSearchParams(hash.replace(/^#/, '')).get('key');
  return k && KEY_RE.test(k) ? k : null;
}

/** Accepts a full invite link (…#key=…) or just the key. */
export function keyFromInput(input: string): string | null {
  const s = input.trim();
  const i = s.indexOf('#');
  if (i >= 0) return keyFromHash(s.slice(i));
  return KEY_RE.test(s) ? s : null;
}

const store = (room: string) => `e2ee:${room}`;
export function rememberKey(room: string, key: string) {
  try {
    sessionStorage.setItem(store(room), key);
  } catch {
    /* private mode */
  }
}

/** The key for this meeting: from the address bar first, then this tab's memory. */
export function keyFor(room: string): string | null {
  const fromHash = typeof location !== 'undefined' ? keyFromHash(location.hash) : null;
  if (fromHash) {
    rememberKey(room, fromHash);
    return fromHash;
  }
  try {
    const k = sessionStorage.getItem(store(room));
    return k && KEY_RE.test(k) ? k : null;
  } catch {
    return null;
  }
}

export const e2eeSupported = () => isE2EESupported();

/**
 * Builds an encrypted LiveKit Room for one connection (each needs its own worker), with the key set
 * and encryption on before connecting. Chat, captions and other data messages are encrypted too.
 */
export function useEncryptedRoom(key: string | null, options: RoomOptions, connectionKey: string) {
  const [room, setRoom] = useState<Room | null>(null);
  useEffect(() => {
    if (!key) return setRoom(null);
    let live = true;
    const keyProvider = new ExternalE2EEKeyProvider();
    const worker = new E2EEWorker();
    const r = new Room({ ...options, encryption: { keyProvider, worker } });
    (async () => {
      await keyProvider.setKey(key);
      await r.setE2EEEnabled(true);
      if (live) setRoom(r);
    })();
    return () => {
      live = false;
      setRoom(null);
      r.disconnect().finally(() => worker.terminate());
    };
    // Options are fixed for a connection; a new token means a new room.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, connectionKey]);
  return room;
}
