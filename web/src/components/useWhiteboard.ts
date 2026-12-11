// Whiteboard session state for the whole call (open/closed, who opened it, hosts-only),
// plus a tiny event bus so the lazy-loaded canvas receives remote changes when it's mounted.
import { useCallback, useEffect, useRef, useState } from 'react';
import i18n from '../i18n';
import { useDataChannel } from '@livekit/components-react';
import { apiCall, hostCall } from '../lib';

export type BoardState = { active: boolean; openedBy: string | null; hostsOnly: boolean };
export type RemoteBoardEvent = { type: 'elements'; elements: unknown[]; from?: string } | { type: 'clear' };

const decoder = new TextDecoder();

export function useWhiteboard(token: string, notify: (text: string, ms?: number) => void) {
  const [state, setState] = useState<BoardState>({ active: false, openedBy: null, hostsOnly: false });
  const listeners = useRef(new Set<(e: RemoteBoardEvent) => void>());
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    apiCall<BoardState>(token, 'me/whiteboard')
      .then((s) => !cancelled && setState({ active: s.active, openedBy: s.openedBy, hostsOnly: s.hostsOnly }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  useDataChannel('whiteboard', (msg) => {
    try {
      const m = JSON.parse(decoder.decode(msg.payload));
      if (m?.type === 'state') {
        setState((prev) => {
          if (!prev.active && m.active) notify(i18n.t('whiteboard.openedNotice', { name: m.openedBy || i18n.t('common.someone') }), 5000);
          return { active: !!m.active, openedBy: m.openedBy ?? null, hostsOnly: !!m.hostsOnly };
        });
      } else if (m?.type === 'elements' && Array.isArray(m.elements)) {
        listeners.current.forEach((fn) => fn({ type: 'elements', elements: m.elements, from: m.from }));
      } else if (m?.type === 'clear') {
        listeners.current.forEach((fn) => fn({ type: 'clear' }));
      }
    } catch {
      /* ignore malformed */
    }
  });

  const subscribe = useCallback((fn: (e: RemoteBoardEvent) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const setOpen = useCallback(
    async (open: boolean) => {
      setError('');
      try {
        const s = await apiCall<BoardState>(token, 'me/whiteboard', { open });
        setState(s);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [token],
  );

  const hostSettings = useCallback(
    async (patch: { hostsOnly?: boolean; clear?: boolean }) => {
      setError('');
      try {
        setState(await hostCall<BoardState>(token, 'whiteboard', patch));
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [token],
  );

  return { state, error, setOpen, hostSettings, subscribe };
}

export type WhiteboardControls = ReturnType<typeof useWhiteboard>;
