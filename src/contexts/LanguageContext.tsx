import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { SupportedLanguage } from '../types/findora';
import { translate, type TranslationKey } from '../lib/i18n';

const STORAGE_KEY = 'findora_ui_lang';

interface LanguageContextValue {
  language: SupportedLanguage;
  setLanguage: (lang: SupportedLanguage) => void;
  t: (key: TranslationKey) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: 'en',
  setLanguage: () => {},
  t: (key) => translate('en', key),
});

function readStoredLanguage(): SupportedLanguage {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    if (val === 'en' || val === 'hi' || val === 'te') return val;
  } catch {
    // Ignore storage errors
  }
  return 'en';
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<SupportedLanguage>(readStoredLanguage);

  const setLanguage = (next: SupportedLanguage) => {
    setLanguageState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      setLanguage,
      t: (key: TranslationKey) => translate(language, key),
    }),
    [language]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
