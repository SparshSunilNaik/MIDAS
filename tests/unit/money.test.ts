import { describe, expect, it } from 'vitest';
import {
  addMinor,
  allocateEvenly,
  applyBasisPoints,
  divRound,
  formatDecimal,
  formatMoney,
  MoneyError,
  mulRatio,
  parseAmount,
  parseDecimal,
  toDecimalString,
  holdingValue,
} from '../../src/core/money.ts';

describe('parseAmount', () => {
  it('parses INR with Indian grouping', () => {
    expect(parseAmount('1,23,456.78', 'INR')).toBe(12345678);
    expect(parseAmount('₹ 500', 'INR')).toBe(50000);
    expect(parseAmount('0.05', 'INR')).toBe(5);
    expect(parseAmount('.5', 'INR')).toBe(50);
    expect(parseAmount('-12.3', 'INR')).toBe(-1230);
  });
  it('respects currency exponent', () => {
    expect(parseAmount('1500', 'JPY')).toBe(1500);
    expect(parseAmount('1.234', 'KWD')).toBe(1234);
    expect(() => parseAmount('1.5', 'JPY')).toThrow(MoneyError);
    expect(() => parseAmount('1.234', 'INR')).toThrow(/at most 2/);
  });
  it('accepts trailing zeros beyond precision but never rounds', () => {
    expect(parseAmount('10.500', 'USD')).toBe(1050);
    expect(() => parseAmount('10.501', 'USD')).toThrow();
  });
  it('rejects junk', () => {
    for (const bad of ['', 'abc', '1.2.3', '--5', '1e5', 'NaN', '12,34,5a']) {
      expect(() => parseAmount(bad, 'INR'), bad).toThrow(MoneyError);
    }
  });
  it('rejects unsupported currencies', () => {
    expect(() => parseAmount('1', 'XXX')).toThrow(/Unsupported/);
  });
  it('rejects values beyond safe integer range', () => {
    expect(() => parseAmount('999999999999999999', 'INR')).toThrow(/overflow/);
  });
});

describe('formatting', () => {
  it('formats with Indian grouping', () => {
    expect(formatMoney(12345678, 'INR')).toBe('₹1,23,456.78');
    expect(formatMoney(100000000000, 'INR')).toBe('₹1,00,00,00,000.00');
    expect(formatMoney(-5, 'INR')).toBe('−₹0.05');
  });
  it('formats western grouping and zero-exponent currencies', () => {
    expect(formatMoney(123456789, 'USD')).toBe('$1,234,567.89');
    expect(formatMoney(1500, 'JPY')).toBe('¥1,500');
    expect(formatMoney(1234, 'KWD')).toBe('KD 1.234');
  });
  it('decimal strings are exact', () => {
    expect(toDecimalString(1, 'INR')).toBe('0.01');
    expect(toDecimalString(-100, 'INR')).toBe('-1.00');
    expect(toDecimalString(7, 'JPY')).toBe('7');
  });
  it('abbreviates for display', () => {
    expect(formatMoney(12_500_000_00, 'INR', { abbreviate: true })).toBe('₹1.25Cr');
    expect(formatMoney(4_50_000_00, 'INR', { abbreviate: true })).toBe('₹4.5L');
  });
});

describe('arithmetic', () => {
  it('detects overflow', () => {
    expect(() => addMinor(Number.MAX_SAFE_INTEGER, 1)).toThrow(/overflow/);
    expect(() => addMinor(0.5, 1)).toThrow();
  });
  it('rounds half-even exactly', () => {
    expect(divRound(5n, 2n)).toBe(2n);
    expect(divRound(7n, 2n)).toBe(4n);
    expect(divRound(-5n, 2n)).toBe(-2n);
    expect(divRound(-7n, 2n)).toBe(-4n);
    expect(divRound(5n, 2n, 'half-up')).toBe(3n);
    expect(divRound(-5n, 2n, 'floor')).toBe(-3n);
  });
  it('applies basis points', () => {
    expect(applyBasisPoints(100000, 1500)).toBe(15000); // 15% of ₹1000
    expect(applyBasisPoints(333, 5000)).toBe(166); // 166.5 → 166 (even)
    expect(mulRatio(1000, 1, 3)).toBe(333);
  });
  it('allocates without losing a paisa', () => {
    expect(allocateEvenly(100, 3)).toEqual([34, 33, 33]);
    expect(allocateEvenly(-100, 3)).toEqual([-34, -33, -33]);
    expect(allocateEvenly(2, 4)).toEqual([1, 1, 0, 0]);
  });
});

describe('decimal quantities', () => {
  it('parses and formats', () => {
    expect(parseDecimal('1.5')).toBe(150000000n);
    expect(formatDecimal(150000000n)).toBe('1.5');
    expect(formatDecimal(parseDecimal('0.00000001'))).toBe('0.00000001');
    expect(() => parseDecimal('0.000000001')).toThrow();
  });
  it('values holdings exactly', () => {
    // 12.5 units at ₹2,431.35 = ₹30,391.875 → half-even → ₹30,391.88
    expect(holdingValue(parseDecimal('12.5'), parseDecimal('2431.35'), 'INR')).toBe(3039188);
    // 3 units at $0.335 = $1.005 → $1.00 (half-even)
    expect(holdingValue(parseDecimal('3'), parseDecimal('0.335'), 'USD')).toBe(100);
  });
});
