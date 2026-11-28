/**
 * Decimal-safe money arithmetic.
 *
 * Every amount is an integer count of minor units held in a BigInt. There is no
 * floating point anywhere in the money path: quantities are stored in
 * thousandths (qty_milli) and all division rounds half-up explicitly.
 */
import { CURRENCIES, type CurrencyCode } from './currency';

export type Minor = bigint;

export function pow10(n: number): bigint {
  return 10n ** BigInt(n);
}

/** floor(n / d + 1/2) for d > 0, symmetric for negative numerators. */
export function roundHalfUpDiv(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new Error('roundHalfUpDiv: denominator must be positive');
  const negative = num < 0n;
  const abs = negative ? -num : num;
  const quotient = (abs * 2n + den) / (2n * den);
  return negative ? -quotient : quotient;
}

const DECIMAL_RE = /^-?\d+(\.\d+)?$/;

/** Parses a user-entered decimal string ("12.345") into minor units. */
export function parseDecimalToMinor(input: string | number, minorUnits: number): bigint {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new Error('INVALID_AMOUNT');
    input = input.toFixed(minorUnits);
  }
  const raw = String(input).trim();
  if (!DECIMAL_RE.test(raw)) throw new Error('INVALID_AMOUNT');
  const negative = raw.startsWith('-');
  const [whole, frac = ''] = raw.replace('-', '').split('.');
  if (frac.length > minorUnits) throw new Error('TOO_MANY_DECIMALS');
  const digits = whole + frac.padEnd(minorUnits, '0');
  const value = BigInt(digits);
  return negative ? -value : value;
}

/** Renders minor units as a plain decimal string without grouping. */
export function minorToDecimalString(minor: bigint, minorUnits: number): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const scale = pow10(minorUnits);
  const whole = abs / scale;
  const frac = abs % scale;
  const body =
    minorUnits === 0
      ? whole.toString()
      : `${whole.toString()}.${frac.toString().padStart(minorUnits, '0')}`;
  return negative ? `-${body}` : body;
}

export interface FormatOptions {
  locale?: string;
  /** Render the ISO code next to the symbol for multi-currency clarity. */
  withCode?: boolean;
}

export function formatMinor(
  minor: bigint,
  currency: CurrencyCode,
  options: FormatOptions = {},
): string {
  const { locale = 'en', withCode = false } = options;
  const meta = CURRENCIES[currency];
  const value = Number(minorToDecimalString(minor, meta.minorUnits));
  try {
    const formatted = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: meta.minorUnits,
      maximumFractionDigits: meta.minorUnits,
    }).format(value);
    return withCode ? `${formatted} ${currency}` : formatted;
  } catch {
    return `${minorToDecimalString(minor, meta.minorUnits)} ${currency}`;
  }
}

/** Formats an IRR amount in toman, as a clearly separate display denomination. */
export function formatToman(minor: bigint, locale = 'fa'): string {
  const rial = Number(minorToDecimalString(minor, CURRENCIES.IRR.minorUnits));
  const toman = rial / 10;
  try {
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(toman)} تومان`;
  } catch {
    return `${Math.round(toman)} toman`;
  }
}

/** price * quantity, where quantity is in thousandths. */
export function mulQty(unitPriceMinor: bigint, qtyMilli: bigint): bigint {
  return roundHalfUpDiv(unitPriceMinor * qtyMilli, 1000n);
}

/** Tax for a net amount, rate expressed in basis points (1000 bp = 10%). */
export function taxOf(netMinor: bigint, rateBp: number): bigint {
  if (!rateBp) return 0n;
  return roundHalfUpDiv(netMinor * BigInt(Math.trunc(rateBp)), 10000n);
}

export function parseQtyMilli(input: string | number): bigint {
  return parseDecimalToMinor(input, 3);
}

/**
 * Converts between currencies with an explicitly supplied rate.
 * rate = quote units per 1 base unit, scaled by rateScale.
 */
export function convertMinor(
  amountMinor: bigint,
  from: CurrencyCode,
  to: CurrencyCode,
  rateNum: bigint,
  rateScale: bigint,
): bigint {
  if (from === to) return amountMinor;
  const fromDp = CURRENCIES[from].minorUnits;
  const toDp = CURRENCIES[to].minorUnits;
  const numerator = amountMinor * rateNum * pow10(toDp);
  const denominator = rateScale * pow10(fromDp);
  return roundHalfUpDiv(numerator, denominator);
}

/**
 * Splits an amount across weights without losing or inventing a minor unit
 * (the largest-remainder method). Used for proportional base-currency posting.
 */
export function allocate(amountMinor: bigint, weights: bigint[]): bigint[] {
  const totalWeight = weights.reduce((sum, w) => sum + w, 0n);
  if (totalWeight === 0n) {
    return weights.map((_, index) => (index === 0 ? amountMinor : 0n));
  }
  const shares = weights.map((w) => (amountMinor * w) / totalWeight);
  const assigned = shares.reduce((sum, s) => sum + s, 0n);
  let remainder = amountMinor - assigned;
  const step = remainder < 0n ? -1n : 1n;
  const order = weights
    .map((w, index) => ({ index, rem: (amountMinor * w) % totalWeight }))
    .sort((a, b) => (a.rem === b.rem ? a.index - b.index : a.rem < b.rem ? 1 : -1));
  let cursor = 0;
  while (remainder !== 0n && order.length > 0) {
    const target = order[cursor % order.length].index;
    shares[target] += step;
    remainder -= step;
    cursor += 1;
  }
  return shares;
}
