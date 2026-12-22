import type { Language } from '@urlaub/domain';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import de from './locales/de.json';
import en from './locales/en.json';

export const resources = { de: { translation: de }, en: { translation: en } } as const;

function initialLanguage(): Language {
  return navigator.language.toLowerCase().startsWith('de') ? 'de' : 'en';
}

const startLanguage = initialLanguage();
// Schon vor der Anmeldung muss `lang` zur angezeigten Sprache passen, sonst liest der Screenreader falsch vor.
document.documentElement.lang = startLanguage;

void i18n.use(initReactI18next).init({
  resources,
  lng: startLanguage,
  fallbackLng: 'de',
  interpolation: { escapeValue: false }, // React escaped bereits
});

/** Wechselt die Sprache und hält das lang-Attribut für Screenreader aktuell. */
export function setLanguage(language: Language): void {
  void i18n.changeLanguage(language);
  document.documentElement.lang = language;
}

export default i18n;
