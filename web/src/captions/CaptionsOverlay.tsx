// Caption lines over the bottom of the stage: one line per recent speaker, newest last.
import { useTranslation } from 'react-i18next';
import type { LiveLine } from './useCaptions';
import type { TranscriberStatus } from './transcriber';

export function CaptionsOverlay({ lines, status, transcribing }: { lines: LiveLine[]; status: TranscriberStatus; transcribing: boolean }) {
  const { t } = useTranslation();
  const loading = transcribing && status.state === 'loading';
  const failed = transcribing && status.state === 'error';
  if (!lines.length && !loading && !failed) return null;
  return (
    <div className="captions" role="log" aria-live="polite" aria-label={t('captions.label')}>
      {loading && <div className="caption-status">{status.pct ? t('captions.loadingPct', { pct: status.pct }) : t('captions.loading')} {t('captions.firstTime')}</div>}
      {failed && <div className="caption-status error">{t('captions.error', { message: status.message ?? '' })}</div>}
      {lines.map((l) => (
        <div key={l.identity} className={`caption-line ${l.final ? '' : 'partial'}`}>
          <span className="caption-name">{l.name}</span> {l.text}
        </div>
      ))}
    </div>
  );
}
