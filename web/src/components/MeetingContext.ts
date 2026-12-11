import { createContext, useContext } from 'react';

/** Per-call info that many components need (token for authenticated API calls, host flag). */
export type MeetingInfo = { room: string; token: string; isHost: boolean; /** end-to-end encryption key, if encrypted */ e2eeKey?: string | null };
export const MeetingContext = createContext<MeetingInfo | null>(null);

export function useMeeting(): MeetingInfo {
  const ctx = useContext(MeetingContext);
  if (!ctx) throw new Error('useMeeting must be used inside a meeting');
  return ctx;
}
