import { describe, expect, it } from 'vitest';
import {
  allocate,
  convertMinor,
  formatMinor,
  minorToDecimalString,
  mulQty,
  parseDecimalToMinor,
  parseQtyMilli,
  roundHalfUpDiv,
  taxOf,
} from '../shared/money';

describe('money parsing', () => {
  it('respects each currency’s minor units', () => {
    expect(parseDecimalToMinor('12.34', 2)).toBe(1234n);
    expect(parseDecimalToMinor('12.345', 3)).toBe(12345n);
    expect(parseDecimalToMinor('1000', 0)).toBe(1000n);
  });

  it('rejects more decimals than the currency allows', () => {
    expect(() => parseDecimalToMinor('12.345', 2)).toThrow('TOO_MANY_DECIMALS');
    expect(() => parseDecimalToMinor('abc', 2)).toThrow('INVALID_AMOUNT');
  });

  it('round-trips through decimal strings', () => {
    expect(minorToDecimalString(12345n, 3)).toBe('12.345');
    expect(minorToDecimalString(5n, 2)).toBe('0.05');
    expect(minorToDecimalString(-1234n, 2)).toBe('-12.34');
  });

  it('formats IQD with three decimals', () => {
    const text = formatMinor(1234567n, 'IQD', { locale: 'en-US' });
    expect(text).toContain('1,234.567');
  });
});

describe('rounding', () => {
  it('rounds half away from zero', () => {
    expect(roundHalfUpDiv(5n, 2n)).toBe(3n);
    expect(roundHalfUpDiv(-5n, 2n)).toBe(-3n);
    expect(roundHalfUpDiv(4n, 3n)).toBe(1n);
  });

  it('multiplies fractional quantities', () => {
    // 19.99 × 1.5 = 29.985 → 29.99 (half-up at 2dp)
    expect(mulQty(1999n, 1500n)).toBe(2999n);
    expect(parseQtyMilli('1.5')).toBe(1500n);
  });

  it('computes tax from basis points', () => {
    expect(taxOf(10000n, 1500)).toBe(1500n);
    expect(taxOf(999n, 0)).toBe(0n);
  });
});

describe('currency conversion', () => {
  const SCALE = 1_000_000_000n;

  it('converts USD to IQD using differing minor units', () => {
    // 100.00 USD at 1320 IQD/USD = 132,000 IQD = 132,000,000 minor (3dp)
    expect(convertMinor(10000n, 'USD', 'IQD', 1320n * SCALE, SCALE)).toBe(132_000_000n);
  });

  it('converts back without drift', () => {
    expect(convertMinor(132_000_000n, 'IQD', 'USD', SCALE, 1320n * SCALE)).toBe(10000n);
  });

  it('keeps the identity when currencies match', () => {
    expect(convertMinor(1234n, 'USD', 'USD', 1n, 1n)).toBe(1234n);
  });
});

describe('allocation', () => {
  it('never loses or invents a minor unit', () => {
    const shares = allocate(100n, [1n, 1n, 1n]);
    expect(shares.reduce((sum, share) => sum + share, 0n)).toBe(100n);
    expect(shares).toEqual([34n, 33n, 33n]);
  });

  it('allocates proportionally to weights', () => {
    const shares = allocate(1000n, [300n, 700n]);
    expect(shares).toEqual([300n, 700n]);
  });

  it('handles zero weights', () => {
    expect(allocate(50n, [0n, 0n])).toEqual([50n, 0n]);
  });
});
