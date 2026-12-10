import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_LANGUAGE, getLanguage, LANGUAGE_STORAGE_KEY, setCurrentLanguage, SUPPORTED_LANGUAGES, translate } from './index';

const LanguageContext = createContext({
  language: DEFAULT_LANGUAGE,
  setLanguage: () => {},
  toggleLanguage: () => {},
  t: (key, vars) => translate(key, vars),
});

export function LanguageProvider({ children }) {
  const [language, setLanguageState] = useState(() => getLanguage());

  useEffect(() => {
    setCurrentLanguage(language);
  }, [language]);

  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key !== LANGUAGE_STORAGE_KEY) return;
      const next = SUPPORTED_LANGUAGES.includes(event.newValue) ? event.newValue : DEFAULT_LANGUAGE;
      setCurrentLanguage(next);
      setLanguageState(next);
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setLanguage = useCallback((lang) => {
    const next = SUPPORTED_LANGUAGES.includes(lang) ? lang : DEFAULT_LANGUAGE;
    setCurrentLanguage(next);
    setLanguageState(next);
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguageState((prev) => {
      const next = prev === 'en' ? 'bs' : 'en';
      setCurrentLanguage(next);
      return next;
    });
  }, []);

  const t = useCallback(
    (key, vars) => translate(key, vars, language),
    [language]
  );

  const value = useMemo(
    () => ({ language, setLanguage, toggleLanguage, t }),
    [language, setLanguage, toggleLanguage, t]
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
