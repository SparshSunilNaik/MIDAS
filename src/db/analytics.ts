/**
 * Deterministic financial analytics computed directly from posted journal lines.
 *
 * Formulas (all in integer minor units, per currency):
 *   income(period)   = Σ credits − Σ debits on income accounts      (natural income balance change)
 *   expense(period)  = Σ debits − Σ credits on expense accounts     (natural expense balance change)
 *   net cash flow    = income − expense
 *   savings rate     = net / income                                (undefined when income = 0)
 *   net worth(date)  = Σ asset balances − Σ liability balances      (as of date, inclusive)
 *
 * Transfers between the owner's accounts touch only asset/liability accounts and therefore
 * never appear in income or expense totals. Reversals net out automatically.
 */
import { addMonthsToMonth, monthEnd, monthOf, monthRange, monthStart } from '../core/dates.ts';
import type { AccountType } from '../core/ledger.ts';
import { naturalBalance } from '../core/ledger.ts';
import type { Space } from './space.ts';
import { all } from './sqlite.ts';

export const LIQUID_SUBTYPES = ['cash', 'bank', 'wallet', 'savings'];

export interface MonthFlow {
  month: string;
  income: number;
  expense: number;
  net: number;
}

export function monthlyFlows(space: Space, fromMonth: string, toMonth: string, currency = space.baseCurrency): MonthFlow[] {
  const rows = all<{ m: string; type: AccountType; s: number }>(
    space.db,
    `SELECT substr(e.date, 1, 7) m, a.type, SUM(l.amount_minor) s
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE a.type IN ('income','expense') AND e.date >= ? AND e.date <= ? AND l.currency = ?
      GROUP BY m, a.type`,
    monthStart(fromMonth),
    monthEnd(toMonth),
    currency,
  );
  return monthRange(fromMonth, toMonth).map((month) => {
    const inc = rows.find((r) => r.m === month && r.type === 'income');
    const exp = rows.find((r) => r.m === month && r.type === 'expense');
    const income = naturalBalance('income', inc?.s ?? 0);
    const expense = naturalBalance('expense', exp?.s ?? 0);
    return { month, income, expense, net: income - expense };
  });
}

export interface CategoryTotal {
  accountId: string;
  name: string;
  type: 'income' | 'expense';
  total: number;
  count: number;
}

export function categoryTotals(
  space: Space,
  from: string,
  to: string,
  type: 'income' | 'expense' = 'expense',
  currency = space.baseCurrency,
): CategoryTotal[] {
  const rows = all<{ id: string; name: string; s: number; n: number }>(
    space.db,
    `SELECT a.id, a.name, SUM(l.amount_minor) s, COUNT(DISTINCT e.id) n
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE a.type = ? AND e.date >= ? AND e.date <= ? AND l.currency = ?
      GROUP BY a.id ORDER BY a.name`,
    type,
    from,
    to,
    currency,
  );
  return rows
    .map((r) => ({ accountId: r.id, name: r.name, type, total: naturalBalance(type, r.s), count: r.n }))
    .filter((r) => r.total !== 0)
    .sort((a, b) => b.total - a.total);
}

/** Per-category monthly totals: map categoryId → month → natural amount. */
export function categoryMonthly(space: Space, fromMonth: string, toMonth: string, type: 'income' | 'expense', currency = space.baseCurrency) {
  const rows = all<{ id: string; m: string; s: number }>(
    space.db,
    `SELECT a.id, substr(e.date, 1, 7) m, SUM(l.amount_minor) s
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE a.type = ? AND e.date >= ? AND e.date <= ? AND l.currency = ?
      GROUP BY a.id, m`,
    type,
    monthStart(fromMonth),
    monthEnd(toMonth),
    currency,
  );
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const m = out.get(r.id) ?? new Map<string, number>();
    m.set(r.m, naturalBalance(type, r.s));
    out.set(r.id, m);
  }
  return out;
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
  accounts: { id: string; name: string; type: AccountType; subtype: string; currency: string; balance: number; archived: boolean }[];
  otherCurrencies: { currency: string; assets: number; liabilities: number }[];
}

export function snapshot(space: Space, asOf: string): Snapshot {
  const currency = space.baseCurrency;
  const bal = space.balances(asOf);
  const accts = space.accounts();
  let liquid = 0;
  let investments = 0;
  let otherAssets = 0;
  let liabilities = 0;
  const other = new Map<string, { currency: string; assets: number; liabilities: number }>();
  for (const a of accts) {
    const b = bal.get(a.id) ?? 0;
    if (a.currency !== currency) {
      const o = other.get(a.currency) ?? { currency: a.currency, assets: 0, liabilities: 0 };
      if (a.type === 'asset') o.assets += b;
      if (a.type === 'liability') o.liabilities += b;
      other.set(a.currency, o);
      continue;
    }
    if (a.type === 'asset') {
      if (LIQUID_SUBTYPES.includes(a.subtype)) liquid += b;
      else if (a.subtype === 'investment') investments += b;
      else otherAssets += b;
    } else if (a.type === 'liability') liabilities += b;
  }
  const month = monthOf(asOf);
  const [flow] = monthlyFlows(space, month, month, currency);
  const assets = liquid + investments + otherAssets;
  return {
    currency,
    asOf,
    liquid,
    investments,
    otherAssets,
    assets,
    liabilities,
    netWorth: assets - liabilities,
    month,
    monthIncome: flow!.income,
    monthExpense: flow!.expense,
    monthNet: flow!.net,
    savingsRateBp: flow!.income > 0 ? Math.round((flow!.net * 10_000) / flow!.income) : null,
    accounts: accts
      .filter((a) => a.type === 'asset' || a.type === 'liability')
      .map((a) => ({ id: a.id, name: a.name, type: a.type, subtype: a.subtype, currency: a.currency, balance: bal.get(a.id) ?? 0, archived: a.archived })),
    otherCurrencies: [...other.values()],
  };
}

/** Month-end net worth series (base currency). */
export function netWorthSeries(space: Space, fromMonth: string, toMonth: string) {
  const currency = space.baseCurrency;
  const rows = all<{ m: string; type: AccountType; s: number }>(
    space.db,
    `SELECT substr(e.date, 1, 7) m, a.type, SUM(l.amount_minor) s
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE a.type IN ('asset','liability') AND l.currency = ? AND e.date <= ?
      GROUP BY m, a.type ORDER BY m`,
    currency,
    monthEnd(toMonth),
  );
  let assets = 0;
  let liabilities = 0;
  const byMonth = new Map<string, { a: number; l: number }>();
  for (const r of rows) {
    const cur = byMonth.get(r.m) ?? { a: 0, l: 0 };
    if (r.type === 'asset') cur.a += r.s;
    else cur.l += -r.s;
    byMonth.set(r.m, cur);
  }
  // carry-forward cumulative sums; months before fromMonth are folded into the opening value
  const months = [...byMonth.keys()].sort();
  for (const m of months) {
    if (m < fromMonth) {
      assets += byMonth.get(m)!.a;
      liabilities += byMonth.get(m)!.l;
    }
  }
  return monthRange(fromMonth, toMonth).map((month) => {
    const d = byMonth.get(month);
    if (d) {
      assets += d.a;
      liabilities += d.l;
    }
    return { month, assets, liabilities, netWorth: assets - liabilities };
  });
}

/** Average monthly flows over the trailing `n` complete months before `month`. */
export function trailingAverages(space: Space, month: string, n: number) {
  const from = addMonthsToMonth(month, -n);
  const to = addMonthsToMonth(month, -1);
  const flows = monthlyFlows(space, from, to);
  const sum = (k: 'income' | 'expense') => flows.reduce((s, f) => s + f[k], 0);
  return {
    months: flows,
    avgIncome: Math.round(sum('income') / n),
    avgExpense: Math.round(sum('expense') / n),
  };
}

/** Flag individual expense lines far above their category's typical size. */
export function unusualTransactions(space: Space, from: string, to: string, currency = space.baseCurrency) {
  const rows = all<{ entry_id: string; date: string; description: string; account_id: string; name: string; amt: number }>(
    space.db,
    `SELECT l.entry_id, e.date, e.description, a.id account_id, a.name, l.amount_minor amt
       FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
      WHERE a.type = 'expense' AND l.amount_minor > 0 AND e.reverses_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM journal_entries x WHERE x.reverses_id = e.id)
        AND e.date >= ? AND e.date <= ? AND l.currency = ?`,
    from,
    to,
    currency,
  );
  const byCat = new Map<string, number[]>();
  for (const r of rows) byCat.set(r.account_id, [...(byCat.get(r.account_id) ?? []), r.amt]);
  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
  };
  // identical amounts that repeat (subscriptions, rent) are routine, not unusual
  const repeats = new Map<string, number>();
  for (const r of rows) repeats.set(`${r.account_id}:${r.amt}`, (repeats.get(`${r.account_id}:${r.amt}`) ?? 0) + 1);
  const out: { entryId: string; date: string; description: string; category: string; amount: number; median: number; ratio: number }[] = [];
  for (const r of rows) {
    const xs = byCat.get(r.account_id)!;
    if (xs.length < 4 || (repeats.get(`${r.account_id}:${r.amt}`) ?? 0) >= 3) continue;
    const med = median(xs);
    if (med > 0 && r.amt >= med * 3) {
      out.push({ entryId: r.entry_id, date: r.date, description: r.description, category: r.name, amount: r.amt, median: med, ratio: Math.round((r.amt / med) * 10) / 10 });
    }
  }
  return out.sort((a, b) => b.ratio - a.ratio).slice(0, 20);
}
