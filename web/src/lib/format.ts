import { currencyInfo, formatMoney as exactMoney, parseAmount, toDecimalString } from '../../../src/core/money.ts';
import { getState } from './store.ts';
import { MONTH_ABBR, monthLabel } from '../../../src/core/dates.ts';

export { parseAmount, toDecimalString, monthLabel, currencyInfo, exactMoney };

/** Privacy-aware money formatting: in privacy mode amounts are masked (display only). */
export function formatMoney(minor: number, cur: string, opts: Parameters<typeof exactMoney>[2] = {}): string {
  if (getState().prefs.privacy) return `${currencyInfo(cur).symbol}•••••`;
  return exactMoney(minor, cur, opts);
}

export function isPrivate(): boolean {
  return getState().prefs.privacy;
}

/** Mask a name (account, payee) in privacy mode. */
export function maskName(name: string): string {
  return getState().prefs.privacy ? `${name.slice(0, 1)}•••` : name;
}

export const money = (minor: number, cur: string, opts: Parameters<typeof formatMoney>[2] = {}) => formatMoney(minor, cur, opts);

export function shortDate(d: string): string {
  const [y, m, day] = d.split('-').map(Number);
  return `${day} ${MONTH_ABBR[m! - 1]} ${y}`;
}

export function dayMonth(d: string): string {
  const [, m, day] = d.split('-').map(Number);
  return `${day} ${MONTH_ABBR[m! - 1]}`;
}

export function shortMonth(month: string): string {
  const [, m] = month.split('-').map(Number);
  return MONTH_ABBR[m! - 1]!;
}

export function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function pct(bp: number | null | undefined, digits = 0): string {
  if (bp === null || bp === undefined) return '—';
  return `${(bp / 100).toFixed(digits)}%`;
}

/** Validate a decimal amount string client-side with the same exact rules as the server. */
export function checkAmount(v: string, cur: string): string | null {
  if (!v.trim()) return 'Enter an amount';
  try {
    const m = parseAmount(v, cur);
    if (m <= 0) return 'Amount must be greater than zero';
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

export const KIND_LABEL: Record<string, string> = {
  income: 'Income',
  expense: 'Expense',
  transfer: 'Transfer',
  borrow: 'Borrowing',
  repayment: 'Repayment',
  opening: 'Opening balance',
  reversal: 'Reversal',
  adjustment: 'Adjustment',
  general: 'Journal',
  refund: 'Refund',
};

export const SUBTYPE_LABEL: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank account',
  wallet: 'Wallet',
  savings: 'Savings',
  investment: 'Investments',
  receivable: 'Receivable',
  credit_card: 'Credit card',
  loan: 'Loan',
  payable: 'Payable',
  opening: 'Opening equity',
  category: 'Category',
  other: 'Other',
};
