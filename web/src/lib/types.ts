/** Response shapes of the MIDAS API (subset used by the web app). */
import type { DomainEvent } from '../../../src/core/city.ts';

export type { DomainEvent };
export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  subtype: string;
  currency: string;
  archived: boolean;
  isSystem: boolean;
  balance: number;
}

export interface EntryLine {
  id: string;
  lineNo: number;
  accountId: string;
  accountName: string;
  accountType: AccountType;
  accountSubtype: string;
  amount: number;
  currency: string;
  memo: string | null;
  reconciliation: 'uncleared' | 'cleared' | 'reconciled';
}

export interface Entry {
  id: string;
  seq: number;
  date: string;
  description: string;
  payee: string | null;
  memo: string | null;
  kind: string;
  source: string;
  currency: string;
  gross: number;
  createdAt: string;
  postedAt: string;
  reversesId: string | null;
  reversedById: string | null;
  importBatchId: string | null;
  recurringId: string | null;
  proposalId: string | null;
  idempotencyKey: string | null;
  lines: EntryLine[];
}

export interface MonthFlow {
  month: string;
  income: number;
  expense: number;
  net: number;
}

export interface BudgetStatus {
  categoryId: string;
  categoryName: string;
  currency: string;
  month: string;
  base: number;
  carry: number;
  available: number;
  spent: number;
  remaining: number;
  ratioBp: number | null;
  status: 'ok' | 'warning' | 'over';
  rollover: boolean;
  startMonth: string;
}

export interface Goal {
  id: string;
  theme: 'auto' | 'shield' | 'travel' | 'tech' | 'home' | 'bloom';
  visual: 'shield' | 'travel' | 'tech' | 'home' | 'bloom';
  overEarmarked?: { accountBalance: number; earmarkedTotal: number; shortfall: number } | null;
  name: string;
  target: number;
  currency: string;
  deadline: string | null;
  accountId: string | null;
  accountName: string | null;
  allocated: number;
  remaining: number;
  progressBp: number;
  stage: 'seed' | 'sprout' | 'young' | 'mature' | 'complete';
  monthlyNeeded: number | null;
  monthsLeft: number | null;
  archived: boolean;
  movements: { id: string; date: string; amount: number; note: string | null; createdAt: string }[];
}

export interface DueItem {
  recurringId: string;
  name: string;
  dueDate: string;
  amount: number;
  currency: string;
  opType: string;
  autoPost: boolean;
  overdue: boolean;
}

export interface SnapshotAccount {
  id: string;
  name: string;
  type: AccountType;
  subtype: string;
  currency: string;
  balance: number;
  archived: boolean;
}

export interface Snapshot {
  currency: string;
  asOf: string;
  liquid: number;
  investments: number;
  otherAssets: number;
  assets: number;
  liabilities: number;
  netWorth: number;
  month: string;
  monthIncome: number;
  monthExpense: number;
  monthNet: number;
  savingsRateBp: number | null;
  accounts: SnapshotAccount[];
  otherCurrencies: { currency: string; assets: number; liabilities: number }[];
}

export interface Overview {
  space: { id: string; name: string; kind: string; baseCurrency: string };
  cityName: string;
  showcase: boolean;
  today: string;
  snapshot: Snapshot;
  flows: MonthFlow[];
  budgets: BudgetStatus[];
  goals: Goal[];
  due: DueItem[];
  recentEvents: DomainEvent[];
  latestSeq: number;
  integrity: { ok: boolean; problems: string[] };
  topCategories: { accountId: string; name: string; total: number; count: number }[];
}

export interface OpResponse {
  entry: Entry;
  event: DomainEvent | null;
  replayed: boolean;
}
