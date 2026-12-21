/**
 * In-browser DEMO ledger for the static showcase. It reuses MIDAS's pure double-entry rules
 * (operationToDraft + validateDraft) on fictional data held in memory only. Nothing is saved,
 * nothing is sent anywhere, and a page reload (or "Reset demo") restores the seed.
 */
import type { AccountRef, DomainEvent } from '../../../src/core/city.ts';
import { type Account, type AccountType, LedgerError, naturalBalance, type Operation, operationToDraft, validateDraft } from '../../../src/core/ledger.ts';
import type { BudgetStatus, Goal, MonthFlow, Overview, Snapshot } from '../../src/lib/types.ts';
import raw from './data.generated.json';

export interface DemoAccount {
  id: string;
  name: string;
  type: AccountType;
  subtype: string;
  currency: string;
  archived: boolean;
  isSystem: boolean;
  balance: number;
}

export interface DemoLine {
  accountId: string;
  accountName: string;
  accountType: AccountType;
  amount: number;
}

export interface DemoEntry {
  id: string;
  seq: number;
  date: string;
  description: string;
  kind: string;
  currency: string;
  gross: number;
  demo: boolean;
  reversedById?: string | null;
  reversesId?: string | null;
  lines: DemoLine[];
}

export interface DemoData {
  generatedFor: string;
  notice: string;
  persona: string;
  cityName: string;
  currency: string;
  today: string;
  month: string;
  accounts: DemoAccount[];
  snapshot: Snapshot;
  flows: MonthFlow[];
  budgets: BudgetStatus[];
  goals: Goal[];
  due: Overview['due'];
  topCategories: Overview['topCategories'];
  entries: DemoEntry[];
  events: DomainEvent[];
  latestSeq: number;
  baseline: {
    currency: string;
    startMonth: string;
    startLiquid: number;
    startNetWorth: number;
    months: number;
    baseIncome: number;
    baseExpenseByCategory: { id: string; name: string; monthly: number }[];
    historyExpenseStdDev: number;
    liabilities: { id: string; name: string; balance: number }[];
  };
  portfolio: { marketValue: number; costBasis: number; unrealized: number; unrealizedBp: number | null };
  report: { title: string; summary: string; findings: { claim: string; severity: string; evidence: { tool: string; detail: string }[] }[]; suggestions: string[]; disclaimer: string } | null;
}

const LIQUID = ['cash', 'bank', 'wallet', 'savings'];

/** A fresh deep copy of the synthetic seed. */
export function initialState(): DemoData {
  const d = structuredClone(raw) as unknown as DemoData;
  for (const e of d.entries) e.demo = false;
  return d;
}

export function overviewOf(d: DemoData): Overview {
  return {
    space: { id: 'showcase', name: `${d.cityName} Showcase`, kind: 'showcase', baseCurrency: d.currency },
    cityName: d.cityName,
    showcase: true,
    today: d.today,
    snapshot: d.snapshot,
    flows: d.flows,
    budgets: d.budgets,
    goals: d.goals,
    due: d.due,
    recentEvents: d.events,
    latestSeq: d.latestSeq,
    integrity: { ok: true, problems: [] },
    topCategories: d.topCategories,
  };
}

function budgetFrom(b: BudgetStatus, spent: number): BudgetStatus {
  const ratioBp = b.available > 0 ? Math.round((spent * 10_000) / b.available) : spent > 0 ? null : 0;
  const status: BudgetStatus['status'] = spent > b.available ? 'over' : b.available > 0 && spent * 10 >= b.available * 8 ? 'warning' : 'ok';
  return { ...b, spent, remaining: b.available - spent, ratioBp, status };
}

export interface ApplyResult {
  state: DemoData;
  entry: DemoEntry;
  event: DomainEvent;
}

/**
 * Validate and apply one fictional operation with the real MIDAS double-entry rules.
 * Throws LedgerError / MoneyError without touching the state when anything is invalid.
 */
export function applyOperation(d: DemoData, op: Operation): ApplyResult {
  const accounts = new Map<string, Account>(d.accounts.map((a) => [a.id, a]));
  const draft = operationToDraft(op, accounts);
  validateDraft(draft, accounts);
  const next = structuredClone(d);
  const byId = new Map(next.accounts.map((a) => [a.id, a]));
  let income = 0;
  let expense = 0;
  const lines: DemoLine[] = [];
  for (const l of draft.lines) {
    const a = byId.get(l.accountId)!;
    const delta = naturalBalance(a.type, l.amount);
    a.balance += delta;
    if (!Number.isSafeInteger(a.balance)) throw new LedgerError('overflow', 'Amount too large for the demo');
    if (a.type === 'income') income += delta;
    if (a.type === 'expense') {
      expense += delta;
      const b = next.budgets.find((x) => x.categoryId === a.id);
      if (b && draft.date.slice(0, 7) === next.month) Object.assign(b, budgetFrom(b, b.spent + delta));
    }
    lines.push({ accountId: a.id, accountName: a.name, accountType: a.type, amount: l.amount });
  }
  // snapshot (base currency only — the showcase has a single currency)
  const s = next.snapshot;
  s.liquid = 0;
  s.investments = 0;
  s.otherAssets = 0;
  s.liabilities = 0;
  for (const a of next.accounts) {
    if (a.type === 'asset') {
      if (LIQUID.includes(a.subtype)) s.liquid += a.balance;
      else if (a.subtype === 'investment') s.investments += a.balance;
      else s.otherAssets += a.balance;
    } else if (a.type === 'liability') s.liabilities += a.balance;
  }
  s.assets = s.liquid + s.investments + s.otherAssets;
  s.netWorth = s.assets - s.liabilities;
  s.accounts = s.accounts.map((x) => ({ ...x, balance: byId.get(x.id)?.balance ?? x.balance }));
  if (draft.date.slice(0, 7) === next.month) {
    s.monthIncome += income;
    s.monthExpense += expense;
    s.monthNet = s.monthIncome - s.monthExpense;
    s.savingsRateBp = s.monthIncome > 0 ? Math.round((s.monthNet * 10_000) / s.monthIncome) : null;
    const f = next.flows[next.flows.length - 1];
    if (f && f.month === next.month) {
      f.income += income;
      f.expense += expense;
      f.net = f.income - f.expense;
    }
  }
  const seq = (next.entries.reduce((m, e) => Math.max(m, e.seq), 0) || 0) + 1;
  const gross = draft.lines.filter((l) => l.amount > 0).reduce((t, l) => t + l.amount, 0);
  const entry: DemoEntry = { id: `demo_${seq}`, seq, date: draft.date, description: draft.description, kind: draft.kind, currency: draft.currency, gross, demo: true, lines };
  next.entries = [entry, ...next.entries].slice(0, 200);
  const credit = [...draft.lines].filter((l) => l.amount < 0).sort((a, b) => a.amount - b.amount)[0]!;
  const debit = [...draft.lines].filter((l) => l.amount > 0).sort((a, b) => b.amount - a.amount)[0]!;
  const ref = (id: string): AccountRef => {
    const a = byId.get(id)!;
    return { id: a.id, name: a.name, type: a.type, subtype: a.subtype };
  };
  next.latestSeq += 1;
  const event: DomainEvent = {
    seq: next.latestSeq,
    id: `demo_evt_${next.latestSeq}`,
    at: new Date().toISOString(),
    type: 'entry.posted',
    entryId: entry.id,
    payload: { kind: draft.kind, amount: gross, currency: draft.currency, description: draft.description, date: draft.date, from: ref(credit.accountId), to: ref(debit.accountId), source: 'demo' },
  };
  next.events = [event, ...next.events].slice(0, 30);
  return { state: next, entry, event };
}

export function accountRef(d: DemoData, id: string): AccountRef | null {
  const a = d.accounts.find((x) => x.id === id);
  return a ? { id: a.id, name: a.name, type: a.type, subtype: a.subtype } : null;
}
