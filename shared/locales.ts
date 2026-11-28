export type Locale = 'en' | 'fa' | 'ckb' | 'ar';

export const LOCALES: Locale[] = ['en', 'fa', 'ckb', 'ar'];

export const RTL_LOCALES: Locale[] = ['fa', 'ckb', 'ar'];

export function isRtl(locale: Locale): boolean {
  return RTL_LOCALES.includes(locale);
}

export const LOCALE_LABELS: Record<Locale, { native: string; english: string; dir: 'ltr' | 'rtl' }> = {
  en: { native: 'English', english: 'English', dir: 'ltr' },
  fa: { native: 'فارسی', english: 'Persian', dir: 'rtl' },
  ckb: { native: 'کوردی', english: 'Kurdish Sorani', dir: 'rtl' },
  ar: { native: 'العربية', english: 'Arabic', dir: 'rtl' },
};

/** Intl locale identifiers (Sorani uses the Iraq region tag). */
export const INTL_LOCALE: Record<Locale, string> = {
  en: 'en-US',
  fa: 'fa-IR',
  ckb: 'ckb-IQ',
  ar: 'ar-IQ',
};

export interface CountryOption {
  code: string;
  name: string;
  timezone: string;
  currency: 'USD' | 'IQD' | 'IRR';
  locale: Locale;
}

/** Countries the platform ships defaults for; more can be added in settings. */
export const COUNTRIES: CountryOption[] = [
  { code: 'IQ', name: 'Iraq', timezone: 'Asia/Baghdad', currency: 'IQD', locale: 'ckb' },
  { code: 'IR', name: 'Iran', timezone: 'Asia/Tehran', currency: 'IRR', locale: 'fa' },
  { code: 'AE', name: 'United Arab Emirates', timezone: 'Asia/Dubai', currency: 'USD', locale: 'ar' },
  { code: 'SA', name: 'Saudi Arabia', timezone: 'Asia/Riyadh', currency: 'USD', locale: 'ar' },
  { code: 'TR', name: 'Türkiye', timezone: 'Europe/Istanbul', currency: 'USD', locale: 'en' },
  { code: 'US', name: 'United States', timezone: 'America/New_York', currency: 'USD', locale: 'en' },
  { code: 'GB', name: 'United Kingdom', timezone: 'Europe/London', currency: 'USD', locale: 'en' },
  { code: 'DE', name: 'Germany', timezone: 'Europe/Berlin', currency: 'USD', locale: 'en' },
];
