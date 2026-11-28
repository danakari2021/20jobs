/**
 * Currency metadata. Minor units follow ISO 4217, so the platform never assumes
 * every currency has two decimals (IQD has three, IRR two).
 */
export type CurrencyCode = 'USD' | 'IQD' | 'IRR';

export interface CurrencyMeta {
  code: CurrencyCode;
  name: string;
  minorUnits: number;
  symbol: string;
}

export const CURRENCIES: Record<CurrencyCode, CurrencyMeta> = {
  USD: { code: 'USD', name: 'US Dollar', minorUnits: 2, symbol: '$' },
  IQD: { code: 'IQD', name: 'Iraqi Dinar', minorUnits: 3, symbol: 'د.ع' },
  IRR: { code: 'IRR', name: 'Iranian Rial', minorUnits: 2, symbol: '﷼' },
};

export const CURRENCY_CODES = Object.keys(CURRENCIES) as CurrencyCode[];

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && (CURRENCY_CODES as string[]).includes(value);
}

export function currencyMeta(code: CurrencyCode): CurrencyMeta {
  return CURRENCIES[code];
}

/**
 * Toman is a *display denomination* only (1 toman = 10 rial). It is never a
 * stored currency and never replaces IRR in accounting records.
 */
export const TOMAN_PER_RIAL = 10;
