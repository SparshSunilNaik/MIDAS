/**
 * Exact money arithmetic for MIDAS.
 *
 * All monetary amounts are represented as integer *minor units* (e.g. paise for INR,
 * cents for USD, fils for KWD, yen for JPY). Floating-point numbers are never used to
 * hold or combine money. Every arithmetic helper verifies that results remain safe
 * integers and throws instead of silently losing precision.
 */

export interface CurrencyInfo {
  code: string;
  /** Number of minor-unit digits (INR=2, JPY=0, KWD=3). */
  exponent: number;
  symbol: string;
  name: string;
  /** Digit grouping style used when formatting. */
  grouping: 'indian' | 'western';
}

export const CURRENCIES: Readonly<Record<string, CurrencyInfo>> = Object.freeze({
  INR: { code: 'INR', exponent: 2, symbol: '₹', name: 'Indian rupee', grouping: 'indian' },
  USD: { code: 'USD', exponent: 2, symbol: '$', name: 'US dollar', grouping: 'western' },
  EUR: { code: 'EUR', exponent: 2, symbol: '€', name: 'Euro', grouping: 'western' },
  GBP: { code: 'GBP', exponent: 2, symbol: '£', name: 'Pound sterling', grouping: 'western' },
  JPY: { code: 'JPY', exponent: 0, symbol: '¥', name: 'Japanese yen', grouping: 'western' },
  SGD: { code: 'SGD', exponent: 2, symbol: 'S$', name: 'Singapore dollar', grouping: 'western' },
  AED: { code: 'AED', exponent: 2, symbol: 'AED ', name: 'UAE dirham', grouping: 'western' },
  KWD: { code: 'KWD', exponent: 3, symbol: 'KD ', name: 'Kuwaiti dinar', grouping: 'western' },
  BHD: { code: 'BHD', exponent: 3, symbol: 'BD ', name: 'Bahraini dinar', grouping: 'western' },
  CHF: { code: 'CHF', exponent: 2, symbol: 'CHF ', name: 'Swiss franc', grouping: 'western' },
  AUD: { code: 'AUD', exponent: 2, symbol: 'A$', name: 'Australian dollar', grouping: 'western' },
  CAD: { code: 'CAD', exponent: 2, symbol: 'C$', name: 'Canadian dollar', grouping: 'western' },
});

export const DEFAULT_CURRENCY = 'INR';

/**
 * Ceiling for any single monetary amount a user can enter (10^14 minor units, e.g.
 * ₹1,00,00,00,00,000.00 or $1,000,000,000,000.00). SQLite sums are 64-bit but JavaScript
 * numbers are exact only up to 2^53 ≈ 9.007 × 10^15; node:sqlite throws instead of rounding
 * when a SUM exceeds that. Capping single amounts keeps every realistic aggregate (up to 90
 * maximum-size lines in one account) exact, and turns the theoretical overflow into a loud
 * error rather than a silent precision loss.
 */
export const MAX_AMOUNT_MINOR = 100_000_000_000_000;

export function assertWithinCeiling(minor: number, label = 'Amount'): void {
  if (Math.abs(minor) > MAX_AMOUNT_MINOR) {
    throw new MoneyError(`${label} is too large: MIDAS accepts at most 10^14 minor units (one hundred trillion) per amount`);
  }
}

export class MoneyError extends Error {
  override name = 'MoneyError';
}

export function isSupportedCurrency(code: string): boolean {
  return Object.hasOwn(CURRENCIES, code);
}

export function currencyInfo(code: string): CurrencyInfo {
  const info = Object.hasOwn(CURRENCIES, code) ? CURRENCIES[code] : undefined;
  if (!info) throw new MoneyError(`Unsupported currency: ${code}`);
  return info;
}

export function assertMinor(value: unknown, label = 'amount'): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} must be a safe integer number of minor units`);
  }
}

export function addMinor(a: number, b: number): number {
  assertMinor(a);
  assertMinor(b);
  const r = a + b;
  if (!Number.isSafeInteger(r)) throw new MoneyError('Monetary overflow');
  return r;
}

export function subMinor(a: number, b: number): number {
  return addMinor(a, -b);
}

export function sumMinor(values: Iterable<number>): number {
  let total = 0;
  for (const v of values) total = addMinor(total, v);
  return total;
}

export type Rounding = 'half-even' | 'half-up' | 'floor' | 'ceil' | 'trunc';

/** Divide two bigints with an explicit rounding policy. */
export function divRound(num: bigint, den: bigint, mode: Rounding = 'half-even'): bigint {
  if (den === 0n) throw new MoneyError('Division by zero');
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  const q = num / den; // truncates toward zero
  const r = num - q * den;
  if (r === 0n) return q;
  const neg = num < 0n;
  switch (mode) {
    case 'trunc':
      return q;
    case 'floor':
      return neg ? q - 1n : q;
    case 'ceil':
      return neg ? q : q + 1n;
    case 'half-up': {
      const twice = (r < 0n ? -r : r) * 2n;
      if (twice >= den) return neg ? q - 1n : q + 1n;
      return q;
    }
    case 'half-even': {
      const twice = (r < 0n ? -r : r) * 2n;
      if (twice > den) return neg ? q - 1n : q + 1n;
      if (twice < den) return q;
      // exactly half: round to even
      if (q % 2n === 0n) return q;
      return neg ? q - 1n : q + 1n;
    }
  }
}

function toSafe(b: bigint): number {
  if (b > BigInt(Number.MAX_SAFE_INTEGER) || b < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new MoneyError('Monetary overflow');
  }
  return Number(b);
}

/** amount × numerator / denominator, exactly, with explicit rounding. */
export function mulRatio(minor: number, numerator: number | bigint, denominator: number | bigint, mode: Rounding = 'half-even'): number {
  assertMinor(minor);
  return toSafe(divRound(BigInt(minor) * BigInt(numerator), BigInt(denominator), mode));
}

/** Apply a percentage expressed in basis points (1% = 100 bp). */
export function applyBasisPoints(minor: number, bp: number, mode: Rounding = 'half-even'): number {
  if (!Number.isInteger(bp)) throw new MoneyError('Basis points must be an integer');
  return mulRatio(minor, bp, 10_000, mode);
}

/**
 * Split an amount into `parts` integer shares that sum exactly to the input
 * (largest-remainder; earlier shares receive the extra minor units).
 */
export function allocateEvenly(minor: number, parts: number): number[] {
  assertMinor(minor);
  if (!Number.isInteger(parts) || parts <= 0) throw new MoneyError('parts must be a positive integer');
  const base = Math.trunc(minor / parts);
  let rem = minor - base * parts;
  const step = rem >= 0 ? 1 : -1;
  const out: number[] = [];
  for (let i = 0; i < parts; i++) {
    if (rem !== 0) {
      out.push(base + step);
      rem -= step;
    } else out.push(base);
  }
  return out;
}

const AMOUNT_RE = /^([+-])?(\d{1,3}(?:[, _]\d{2,3})*|\d+)?(?:\.(\d*))?$/;

/**
 * Parse a human decimal string ("1,23,456.78", "-12.5", "1 000") into minor units.
 * Rejects more fractional digits than the currency allows — it never silently rounds.
 */
export function parseAmount(input: string, code: string): number {
  const info = currencyInfo(code);
  const cleaned = String(input).trim().replace(/^[^\d+\-.]+/, '');
  if (cleaned === '' || cleaned === '.' || cleaned === '+' || cleaned === '-') {
    throw new MoneyError(`Not a valid amount: "${input}"`);
  }
  const m = AMOUNT_RE.exec(cleaned);
  if (!m) throw new MoneyError(`Not a valid amount: "${input}"`);
  const sign = m[1] === '-' ? -1n : 1n;
  const intPart = (m[2] ?? '0').replace(/[, _]/g, '') || '0';
  const frac = m[3] ?? '';
  if (frac.length > info.exponent) {
    const extra = frac.slice(info.exponent);
    if (/[1-9]/.test(extra)) {
      throw new MoneyError(`${code} supports at most ${info.exponent} decimal places: "${input}"`);
    }
  }
  const fracPadded = (frac.slice(0, info.exponent) + '0'.repeat(info.exponent)).slice(0, info.exponent);
  const big = BigInt(intPart) * 10n ** BigInt(info.exponent) + (fracPadded ? BigInt(fracPadded) : 0n);
  const out = toSafe(sign * big);
  assertWithinCeiling(out);
  return out;
}

/** Exact plain decimal string, e.g. 123456 INR → "1234.56", 5 JPY → "5". */
export function toDecimalString(minor: number, code: string): string {
  assertMinor(minor);
  const { exponent } = currencyInfo(code);
  const neg = minor < 0;
  const digits = String(Math.abs(minor)).padStart(exponent + 1, '0');
  const int = exponent ? digits.slice(0, -exponent) : digits;
  const frac = exponent ? digits.slice(-exponent) : '';
  return (neg ? '-' : '') + int + (frac ? '.' + frac : '');
}

function groupDigits(int: string, grouping: CurrencyInfo['grouping']): string {
  if (int.length <= 3) return int;
  if (grouping === 'indian') {
    const last3 = int.slice(-3);
    let rest = int.slice(0, -3);
    const parts: string[] = [];
    while (rest.length > 2) {
      parts.unshift(rest.slice(-2));
      rest = rest.slice(0, -2);
    }
    if (rest) parts.unshift(rest);
    return parts.join(',') + ',' + last3;
  }
  const parts: string[] = [];
  let rest = int;
  while (rest.length > 3) {
    parts.unshift(rest.slice(-3));
    rest = rest.slice(0, -3);
  }
  parts.unshift(rest);
  return parts.join(',');
}

export interface FormatOptions {
  symbol?: boolean;
  /** Show "+" for positive values. */
  signed?: boolean;
  /** Drop the fractional part when it is zero. */
  compactZeros?: boolean;
  /** Abbreviate large values (1.2L, 3.4Cr / 1.2K, 3.4M). Display only. */
  abbreviate?: boolean;
}

export function formatMoney(minor: number, code: string, opts: FormatOptions = {}): string {
  const info = currencyInfo(code);
  const { symbol = true, signed = false, compactZeros = false, abbreviate = false } = opts;
  const neg = minor < 0;
  const sign = neg ? '−' : signed && minor > 0 ? '+' : '';
  const sym = symbol ? info.symbol : '';
  if (abbreviate) {
    const abs = Math.abs(minor);
    const units = abs / 10 ** info.exponent; // display-only approximation
    const tiers: Array<[number, string]> =
      info.grouping === 'indian'
        ? [
            [1e7, 'Cr'],
            [1e5, 'L'],
            [1e3, 'K'],
          ]
        : [
            [1e9, 'B'],
            [1e6, 'M'],
            [1e3, 'K'],
          ];
    for (const [t, suffix] of tiers) {
      if (units >= t) {
        const v = units / t;
        const s = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
        const trimmed = s.includes('.') ? s.replace(/\.?0+$/, '') : s;
        return `${sign}${sym}${trimmed}${suffix}`;
      }
    }
  }
  const plain = toDecimalString(Math.abs(minor), code);
  let [int, frac] = plain.split('.') as [string, string | undefined];
  int = groupDigits(int, info.grouping);
  if (compactZeros && frac && /^0+$/.test(frac)) frac = undefined;
  return `${sign}${sym}${int}${frac ? '.' + frac : ''}`;
}

// ----------------------------------------------------------------------------------
// Exact decimal quantities (used for portfolio quantities and unit prices)
// ----------------------------------------------------------------------------------

export const QTY_SCALE = 8; // up to 8 fractional digits for quantities and unit prices

/** Parse a non-negative decimal string into a bigint scaled by 10^scale. */
export function parseDecimal(input: string, scale = QTY_SCALE): bigint {
  const s = String(input).trim().replace(/[, _]/g, '');
  const m = /^(-)?(\d+)?(?:\.(\d+))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) throw new MoneyError(`Not a valid decimal: "${input}"`);
  const frac = m[3] ?? '';
  if (frac.length > scale && /[1-9]/.test(frac.slice(scale))) {
    throw new MoneyError(`At most ${scale} decimal places allowed: "${input}"`);
  }
  const padded = (frac + '0'.repeat(scale)).slice(0, scale);
  const v = BigInt(m[2] ?? '0') * 10n ** BigInt(scale) + BigInt(padded || '0');
  return m[1] ? -v : v;
}

export function formatDecimal(value: bigint, scale = QTY_SCALE): string {
  const neg = value < 0n;
  const digits = (neg ? -value : value).toString().padStart(scale + 1, '0');
  const int = digits.slice(0, -scale);
  const frac = digits.slice(-scale).replace(/0+$/, '');
  return (neg ? '-' : '') + int + (frac ? '.' + frac : '');
}

/**
 * Value of `quantity` units at `unitPrice` (both scaled decimals) in currency minor units,
 * rounded half-even exactly once.
 */
export function holdingValue(quantity: bigint, unitPrice: bigint, code: string, scale = QTY_SCALE): number {
  const { exponent } = currencyInfo(code);
  // qty * price has scale 2*scale; convert to minor units (scale = exponent)
  const raw = quantity * unitPrice * 10n ** BigInt(exponent);
  return toSafe(divRound(raw, 10n ** BigInt(2 * scale), 'half-even'));
}
