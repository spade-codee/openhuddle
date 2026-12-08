// Host-side meeting settings (lock, waiting room, passcode) and the waiting-room queue.
// Polls while you're the host so new arrivals show up even with the People panel closed.
import { useCallback, useEffect, useRef, useState } from 'react';
import { hostCall } from '../lib';

export type LobbyEntry = { id: string; name: string; since: number };
export type HostSettings = { locked: boolean; waitingRoom: boolean; passcode: string | null; lobby: LobbyEntry[] };
export type HostControls = {
  settings: HostSettings | null;
  update: (patch: Partial<Pick<HostSettings, 'locked' | 'waitingRoom' | 'passcode'>>) => Promise<void>;
  admit: (id: string | 'all') => Promise<void>;
  deny: (id: string) => Promise<void>;
};

const POLL_MS = 3000;

export function useHostSettings(token: string, isHost: boolean, onArrival?: (names: string[]) => void): HostControls {
  const [settings, setSettings] = useState<HostSettings | null>(null);
  const known = useRef<Set<string>>(new Set());
  const arrival = useRef(onArrival);
  arrival.current = onArrival;

  const apply = useCallback((s: HostSettings) => {
    const fresh = s.lobby.filter((e) => !known.current.has(e.id));
    known.current = new Set(s.lobby.map((e) => e.id));
    if (fresh.length) arrival.current?.(fresh.map((e) => e.name));
    setSettings({ locked: s.locked, waitingRoom: s.waitingRoom, passcode: s.passcode, lobby: s.lobby });
  }, []);

  const refresh = useCallback(async () => {
    try {
      apply(await hostCall<HostSettings>(token, 'status'));
    } catch {
      /* transient: next poll will retry */
    }
  }, [token, apply]);

  useEffect(() => {
    if (!isHost) return;
    refresh();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [isHost, refresh]);

  const update = useCallback<HostControls['update']>(
    async (patch) => apply(await hostCall<HostSettings>(token, 'settings', patch)),
    [token, apply],
  );
  const admit = useCallback<HostControls['admit']>(
    async (id) => {
      await hostCall(token, 'admit', id === 'all' ? { all: true } : { id });
      await refresh();
    },
    [token, refresh],
  );
  const deny = useCallback<HostControls['deny']>(
    async (id) => {
      await hostCall(token, 'deny', { id });
      await refresh();
    },
    [token, refresh],
  );

  return { settings, update, admit, deny };
}
