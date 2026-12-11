import { Trans, useTranslation } from 'react-i18next';
import { navigate } from '../lib';

export default function Left({ room, message, onRejoin }: { room: string; message?: string; onRejoin: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="center-screen">
      <h2>{message || t('left.title')}</h2>
      <p className="muted">
        <Trans i18nKey="common.meetingCode" values={{ room }} components={{ code: <code /> }} />
      </p>
      <div className="row">
        <button className="btn primary" onClick={onRejoin}>
          {t('left.rejoin')}
        </button>
        <button className="btn ghost" onClick={() => navigate('/')}>
          {t('common.backHome')}
        </button>
      </div>
    </div>
  );
}
