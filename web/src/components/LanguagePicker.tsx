import { useTranslation } from 'react-i18next';
import { LANGUAGES, setLanguage, type LanguageCode } from '../i18n';

export default function LanguagePicker({ className = '' }: { className?: string }) {
  const { t, i18n } = useTranslation();
  return (
    <label className={`lang-picker ${className}`}>
      <span className="sr-only">{t('common.language')}</span>
      <span aria-hidden>🌐</span>
      <select value={i18n.resolvedLanguage} onChange={(e) => setLanguage(e.target.value as LanguageCode)} aria-label={t('common.language')}>
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} lang={l.code}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}
