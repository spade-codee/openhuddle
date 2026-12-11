// "The host asks you to unmute": shown only to that person; unmuting stays their choice.
import { useTranslation } from 'react-i18next';
import type { useAskUnmute } from '../meetingSignals';
import { MicIcon } from './Icons';

export default function AskUnmute({ ask }: { ask: ReturnType<typeof useAskUnmute> }) {
  const { t } = useTranslation();
  if (!ask.from) return null;
  return (
    <div className="ask-unmute" role="alertdialog" aria-label={t('askUnmute.title')}>
      <MicIcon size={20} />
      <span>{t('askUnmute.prompt', { name: ask.from })}</span>
      <button className="btn primary small" onClick={ask.accept} autoFocus>
        {t('askUnmute.unmute')}
      </button>
      <button className="btn ghost small" onClick={ask.dismiss}>
        {t('askUnmute.stay')}
      </button>
    </div>
  );
}
