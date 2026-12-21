/**
 * Scenario planning on top of the ledger. Baselines are READ from posted data; running a
 * scenario never creates, edits or reverses journal entries. Hypothetical worlds stay in memory
 * (and, when saved, only their *specification* is stored in the `scenarios` table).
 */
import {
  compareScenarios,
  type ForecastBaseline,
  type ForecastResult,
  parseScenarioSpec,
  runForecast,
  type ScenarioSpec,
  type ScenarioSpecInput,
} from '../core/forecast.ts';
import { addMonthsToMonth, monthEnd, monthOf, monthsBetween, monthStart, todayIn } from '../core/dates.ts';
import { newId } from '../core/ids.ts';
import { LedgerError } from '../core/ledger.ts';
import { toDecimalString } from '../core/money.ts';
import { categoryMonthly, LIQUID_SUBTYPES, monthlyFlows, snapshot } from './analytics.ts';
import type { Actor, Space } from './space.ts';
import { all, get, nowIso, run } from './sqlite.ts';

export interface BaselineOptions {
  today?: string;
  lookbackMonths?: number;
  months?: number;
}

export interface BaselineInfo {
  baseline: ForecastBaseline;
  lookbackMonths: number;
  historyFrom: string;
  historyTo: string;
  history: { month: string; income: number; expense: number; net: number }[];
  dataSufficient: boolean;
}

/**
 * Average monthly transfers between LIQUID accounts (cash/bank/wallet/savings) and non-liquid
 * balance-sheet accounts — investment and other assets, loans and other non-card liabilities —
 * over the window. These are neither income nor expense (so absent from cash-flow averages) yet
 * they move liquid money every month: a SIP into an index fund, loan principal, borrowing.
 * Credit cards are excluded because card spending is already counted as expense when incurred.
 * Only entries that touch a liquid account count; reversals net out naturally.
 */
function otherLiquidFlows(space: Space, from: string, to: string, n: number) {
  const base = space.baseCurrency;
  const liquid = LIQUID_SUBTYPES.map((s) => `'${s}'`).join(',');
  const rows = all<{ id: string; name: string; s: number }>(
    space.db,
    `SELECT a.id, a.name, SUM(l.amount_minor) s
       FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journal_entries e ON e.id = l.entry_id
      WHERE e.date >= ? AND e.date <= ? AND l.currency = ?
        AND ((a.type = 'asset' AND a.subtype NOT IN (${liquid})) OR (a.type = 'liability' AND a.subtype <> 'credit_card'))
        AND EXISTS (SELECT 1 FROM journal_lines x JOIN accounts xa ON xa.id = x.account_id
                     WHERE x.entry_id = e.id AND xa.type = 'asset' AND xa.subtype IN (${liquid}))
      GROUP BY a.id`,
    monthStart(from),
    monthEnd(to),
    base,
  );
  // money INTO a non-liquid account (debit, +) left the liquid accounts: flow = −signed sum
  return rows.map((r) => ({ id: r.id, name: r.name, monthly: Math.round(-r.s / n) })).filter((r) => r.monthly !== 0);
}

/**
 * Baseline = averages over the trailing `lookbackMonths` COMPLETE months before the current
 * month. Projection starts next month from today's posted liquid balance.
 */
export function buildBaseline(space: Space, opts: BaselineOptions = {}): BaselineInfo {
  const today = opts.today ?? todayIn();
  const requested = Math.min(Math.max(opts.lookbackMonths ?? 6, 1), 36);
  const month = monthOf(today);
  const to = addMonthsToMonth(month, -1);
  // Average only over months that have history: a space started 2 months ago must not have its
  // averages diluted by 4 empty months. The first month with any income/expense activity bounds it.
  const first = get<{ d: string | null }>(
    space.db,
    `SELECT MIN(e.date) d FROM journal_entries e WHERE EXISTS (
       SELECT 1 FROM journal_lines l JOIN accounts a ON a.id = l.account_id
        WHERE l.entry_id = e.id AND a.type IN ('income','expense'))`,
  )?.d;
  const earliest = addMonthsToMonth(month, -requested);
  const firstMonth = first && monthOf(first) > earliest ? monthOf(first) : earliest;
  const n = firstMonth > to ? requested : monthsBetween(firstMonth, to) + 1;
  const from = firstMonth > to ? earliest : firstMonth;
  const flows = monthlyFlows(space, from, to);
  const totalIncome = flows.reduce((s, f) => s + f.income, 0);
  const totalExpense = flows.reduce((s, f) => s + f.expense, 0);
  const catMonthly = categoryMonthly(space, from, to, 'expense');
  const names = new Map(space.accounts().map((a) => [a.id, a.name]));
  const baseExpenseByCategory = [...catMonthly.entries()]
    .map(([id, byMonth]) => {
      let s = 0;
      for (const v of byMonth.values()) s += v;
      return { id, name: names.get(id) ?? id, monthly: Math.round(s / n) };
    })
    .filter((c) => c.monthly !== 0)
    .sort((a, b) => b.monthly - a.monthly);
  const mean = totalExpense / n;
  const variance = flows.reduce((s, f) => s + (f.expense - mean) ** 2, 0) / n;
  const snap = snapshot(space, today);
  const baseline: ForecastBaseline = {
    currency: space.baseCurrency,
    startMonth: addMonthsToMonth(month, 1),
    startLiquid: snap.liquid,
    startNetWorth: snap.netWorth,
    months: opts.months ?? 12,
    baseIncome: Math.round(totalIncome / n),
    baseExpenseByCategory,
    historyExpenseStdDev: Math.round(Math.sqrt(variance)),
    liabilities: snap.accounts
      .filter((a) => a.type === 'liability' && a.currency === space.baseCurrency && a.balance !== 0)
      .map((a) => ({ id: a.id, name: a.name, balance: a.balance })),
    otherLiquidFlows: otherLiquidFlows(space, from, to, n),
  };
  return {
    baseline,
    lookbackMonths: n,
    historyFrom: from,
    historyTo: to,
    history: flows,
    dataSufficient: flows.some((f) => f.income !== 0 || f.expense !== 0),
  };
}

export interface SavedScenario {
  id: string;
  name: string;
  spec: ScenarioSpec;
  createdAt: string;
  updatedAt: string;
}

function rowToScenario(r: { id: string; name: string; spec: string; created_at: string; updated_at: string }): SavedScenario {
  return { id: r.id, name: r.name, spec: parseScenarioSpec(JSON.parse(r.spec)), createdAt: r.created_at, updatedAt: r.updated_at };
}

export function listScenarios(space: Space): SavedScenario[] {
  return all<{ id: string; name: string; spec: string; created_at: string; updated_at: string }>(
    space.db,
    'SELECT * FROM scenarios ORDER BY created_at',
  ).map(rowToScenario);
}

export function getScenario(space: Space, id: string): SavedScenario | null {
  const r = get<{ id: string; name: string; spec: string; created_at: string; updated_at: string }>(space.db, 'SELECT * FROM scenarios WHERE id = ?', id);
  return r ? rowToScenario(r) : null;
}

export function createScenario(space: Space, input: ScenarioSpecInput, actor: Actor = 'user'): SavedScenario {
  const spec = parseScenarioSpec(input);
  const id = newId('scn');
  const now = nowIso();
  run(space.db, 'INSERT INTO scenarios (id, name, spec, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', id, spec.name, JSON.stringify(spec), now, now);
  space.audit(actor, 'scenario.created', 'scenario', id, { name: spec.name });
  return getScenario(space, id)!;
}

export function updateScenario(space: Space, id: string, input: ScenarioSpecInput, actor: Actor = 'user'): SavedScenario {
  if (!getScenario(space, id)) throw new LedgerError('not_found', 'Scenario not found');
  const spec = parseScenarioSpec(input);
  run(space.db, 'UPDATE scenarios SET name = ?, spec = ?, updated_at = ? WHERE id = ?', spec.name, JSON.stringify(spec), nowIso(), id);
  space.audit(actor, 'scenario.updated', 'scenario', id, { name: spec.name });
  return getScenario(space, id)!;
}

export function deleteScenario(space: Space, id: string, actor: Actor = 'user'): { deleted: boolean } {
  const s = getScenario(space, id);
  if (!s) throw new LedgerError('not_found', 'Scenario not found');
  run(space.db, 'DELETE FROM scenarios WHERE id = ?', id);
  space.audit(actor, 'scenario.deleted', 'scenario', id, { name: s.name });
  return { deleted: true };
}

/** Run one scenario against the live baseline. Emits a `scenario.run` event; writes no ledger data. */
export function runScenario(space: Space, specInput: ScenarioSpecInput, opts: BaselineOptions & { emit?: boolean } = {}) {
  const spec = parseScenarioSpec(specInput);
  const info = buildBaseline(space, { ...opts, months: spec.months });
  const result = runForecast(info.baseline, spec);
  if (opts.emit !== false) {
    space.emit('scenario.run', null, {
      description: `Scenario "${spec.name}" projected ${spec.months} month(s)`,
      name: spec.name,
      months: spec.months,
      amount: result.summary.endLiquid,
      currency: result.currency,
    });
  }
  return { baseline: info, result };
}

export function compareScenariosFor(space: Space, specs: ScenarioSpecInput[], opts: BaselineOptions & { emit?: boolean } = {}) {
  const parsed = specs.map((s) => parseScenarioSpec(s));
  const months = Math.max(...parsed.map((s) => s.months));
  const info = buildBaseline(space, { ...opts, months });
  const comparison = compareScenarios(info.baseline, parsed);
  if (opts.emit !== false) {
    space.emit('scenario.run', null, {
      description: `Compared ${parsed.length} scenarios`,
      count: parsed.length,
      currency: info.baseline.currency,
    });
  }
  return { baseline: info, ...comparison };
}

// ------------------------------------------------------------------ CSV export

/** Neutralise spreadsheet formula injection in TEXT cells and quote per RFC 4180. */
export function csvText(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  if (/[",\r\n]/.test(v)) v = `"${v.replace(/"/g, '""')}"`;
  return v;
}

export function scenarioCsv(result: ForecastResult): string {
  const c = result.currency;
  const n = (v: number) => toDecimalString(v, c);
  const lines: string[] = [];
  lines.push(['scenario', 'currency'].join(','));
  lines.push([csvText(result.name), csvText(c)].join(','));
  lines.push('');
  lines.push(['month', 'income', 'expense', 'debt_payments', 'debt_interest', 'shocks', 'net', 'liquid', 'net_worth', 'low_band', 'high_band'].join(','));
  for (const r of result.rows) {
    lines.push([csvText(r.month), n(r.income), n(r.expense), n(r.debtPayments), n(r.debtInterest), n(r.shocks), n(r.net), n(r.liquid), n(r.netWorth), n(r.lowBand), n(r.highBand)].join(','));
  }
  lines.push('');
  lines.push('assumption');
  for (const a of result.assumptions) lines.push(csvText(a));
  lines.push(csvText(result.disclaimer));
  return lines.join('\r\n') + '\r\n';
}
