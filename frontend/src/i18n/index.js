import enCommon from './locales/en/common.js';
import enSeparation from './locales/en/separation.js';
import enDownloader from './locales/en/downloader.js';
import enLibrary from './locales/en/library.js';
import enAnalyzer from './locales/en/analyzer.js';
import enStudio from './locales/en/studio.js';

import bsCommon from './locales/bs/common.js';
import bsSeparation from './locales/bs/separation.js';
import bsDownloader from './locales/bs/downloader.js';
import bsLibrary from './locales/bs/library.js';
import bsAnalyzer from './locales/bs/analyzer.js';
import bsStudio from './locales/bs/studio.js';

export const SUPPORTED_LANGUAGES = ['en', 'bs'];
export const DEFAULT_LANGUAGE = 'en';
export const LANGUAGE_STORAGE_KEY = 'appLanguage';

export const translations = {
  en: {
    ...enCommon,
    ...enSeparation,
    ...enDownloader,
    ...enLibrary,
    ...enAnalyzer,
    ...enStudio,
  },
  bs: {
    ...bsCommon,
    ...bsSeparation,
    ...bsDownloader,
    ...bsLibrary,
    ...bsAnalyzer,
    ...bsStudio,
  },
};

export function readStoredLanguage() {
  try {
    const stored = typeof window !== 'undefined' ? window.localStorage?.getItem(LANGUAGE_STORAGE_KEY) : null;
    return SUPPORTED_LANGUAGES.includes(stored) ? stored : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

let currentLanguage = readStoredLanguage();
try {
  if (typeof document !== 'undefined' && document?.documentElement) {
    document.documentElement.lang = currentLanguage;
  }
} catch {
  // Ignore document errors
}

export function getLanguage() {
  return currentLanguage;
}

export function setCurrentLanguage(lang) {
  const next = SUPPORTED_LANGUAGES.includes(lang) ? lang : DEFAULT_LANGUAGE;
  currentLanguage = next;
  try {
    if (typeof window !== 'undefined') {
      window.localStorage?.setItem(LANGUAGE_STORAGE_KEY, next);
      if (document?.documentElement) {
        document.documentElement.lang = next;
      }
    }
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function translate(key, vars = undefined, langOverride = undefined) {
  const lang = langOverride && SUPPORTED_LANGUAGES.includes(langOverride) ? langOverride : currentLanguage;
  const dict = translations[lang] || translations.en;
  let value = dict[key];
  if (value === undefined) {
    value = translations.en[key];
  }
  if (value === undefined) {
    return key;
  }
  if (typeof value === 'function') {
    return value(vars || {});
  }
  if (vars && typeof value === 'string') {
    return value.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''));
  }
  return value;
}
