import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { INTL_LOCALE, isRtl, type Locale } from '../../shared/locales';
import { en, type Dictionary, type TranslationKey } from './locales/en';
import { fa } from './locales/fa';
import { ckb } from './locales/ckb';
import { ar } from './locales/ar';

export const DICTIONARIES: Record<Locale, Dictionary> = { en, fa, ckb, ar };

export type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

interface I18nValue {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  intlLocale: string;
  t: Translate;
}

const I18nContext = createContext<I18nValue | null>(null);

export function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    vars[name] === undefined ? match : String(vars[name]),
  );
}

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo<I18nValue>(() => {
    const dictionary = DICTIONARIES[locale] ?? en;
    return {
      locale,
      dir: isRtl(locale) ? 'rtl' : 'ltr',
      intlLocale: INTL_LOCALE[locale] ?? 'en-US',
      t: (key, vars) => interpolate(dictionary[key] ?? en[key] ?? String(key), vars),
    };
  }, [locale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}

export type { TranslationKey };
