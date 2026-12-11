// Caption lines over the bottom of the stage: one line per recent speaker, newest last.
import type { LiveLine } from './useCaptions';
import type { TranscriberStatus } from './transcriber';

export function CaptionsOverlay({ lines, status, transcribing }: { lines: LiveLine[]; status: TranscriberStatus; transcribing: boolean }) {
  const loading = transcribing && status.state === 'loading';
  const failed = transcribing && status.state === 'error';
  if (!lines.length && !loading && !failed) return null;
  return (
    <div className="captions" role="log" aria-live="polite" aria-label="Live captions">
      {loading && <div className="caption-status">Loading speech model{status.pct ? ` · ${status.pct}%` : '…'} (first time only)</div>}
      {failed && <div className="caption-status error">{status.message}</div>}
      {lines.map((l) => (
        <div key={l.identity} className={`caption-line ${l.final ? '' : 'partial'}`}>
          <span className="caption-name">{l.name}</span> {l.text}
        </div>
      ))}
    </div>
  );
}
