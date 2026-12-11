// UI translations (#19). English ships in the main bundle; other languages load on demand.
// To add a language: copy locales/en.json to locales/<code>.json, translate the values, and add it
// to LANGUAGES below. `npm test` checks that every key and {{placeholder}} matches English.
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import { prefs } from './lib';

export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'Français' },
  { code: 'es', name: 'Español' },
  { code: 'pt', name: 'Português' },
  { code: 'de', name: 'Deutsch' },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]['code'];

const loaders = import.meta.glob<Record<string, unknown>>(['./locales/*.json', '!./locales/en.json'], { import: 'default' });
const known = (c: string): c is LanguageCode => LANGUAGES.some((l) => l.code === c);

/** Saved choice first, then the browser's languages, then English. */
export function detectLanguage(saved = prefs.get('lang'), browser: readonly string[] = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []): LanguageCode {
  if (saved && known(saved)) return saved;
  for (const tag of browser) {
    const base = tag.toLowerCase().split('-')[0];
    if (known(base)) return base;
  }
  return 'en';
}

i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false }, // React already escapes
  returnNull: false,
});

export async function setLanguage(code: LanguageCode, remember = true) {
  if (code !== 'en' && !i18n.hasResourceBundle(code, 'translation')) {
    const load = loaders[`./locales/${code}.json`];
    if (load) i18n.addResourceBundle(code, 'translation', await load());
  }
  await i18n.changeLanguage(code);
  document.documentElement.lang = code;
  if (remember) prefs.set('lang', code);
}

/** Resolves once the starting language is loaded (render after this to avoid a flash of English). */
export const i18nReady = setLanguage(detectLanguage(), false).catch(() => {});

export default i18n;
