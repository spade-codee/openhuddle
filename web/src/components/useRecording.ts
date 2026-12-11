// Cloud recording (host only to control; everyone sees the REC indicator via LiveKit's room state).
import { useCallback, useEffect, useState } from 'react';
import { useIsRecording } from '@livekit/components-react';
import { hostCall } from '../lib';

export type Recording = { file: string; size: number; created: number; url: string };
export type RecordingControls = {
  available: boolean;
  active: boolean;
  busy: boolean;
  error: string;
  recordings: Recording[];
  toggle: () => Promise<void>;
  refresh: () => Promise<void>;
};

export function useRecording(token: string, isHost: boolean): RecordingControls {
  const active = useIsRecording();
  const [available, setAvailable] = useState(false);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    if (!isHost) return;
    try {
      const r = await hostCall<{ available: boolean; recordings: Recording[] }>(token, 'recording');
      setAvailable(r.available);
      setRecordings(r.recordings);
    } catch {
      /* leave as is */
    }
  }, [token, isHost]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Files appear a few seconds after a recording stops; check again then.
  useEffect(() => {
    if (active || !isHost) return;
    const t = setTimeout(refresh, 5000);
    return () => clearTimeout(t);
  }, [active, isHost, refresh]);

  const toggle = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      await hostCall(token, 'record', { on: !active });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [token, active]);

  return { available, active, busy, error, recordings, toggle, refresh };
}

export function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
