/**
 * MIDAS Analyst — a deterministic, model-free analyst. It calls the bounded finance tools,
 * records each call as evidence, and writes a structured report whose every number is copied
 * from tool output. When the data cannot support an answer it says so.
 */
import { daysInMonth, monthEnd, monthOf, monthStart, parseDate } from '../core/dates.ts';
import { formatMoney, toDecimalString } from '../core/money.ts';
import type { Space } from '../db/space.ts';
import { type AnalystTask, DISCLAIMER, type ProposalInput, type Report, type TaskParams } from './report.ts';
import { addDays, lastCompleteMonth, runTool, type ToolContext } from './tools.ts';

interface M {
  minor: number;
  text: string;
}

export interface Stage {
  stage: 'tool' | 'model' | 'validate' | 'proposals' | 'compose';
  name?: string;
  at: string;
  ms: number;
  ok: boolean;
  detail?: string;
}

/** Runs tools and keeps an honest log of what was called. */
export class Evidence {
  stages: Stage[] = [];
  outputs: { tool: string; input: unknown; output: unknown }[] = [];
  ctx: ToolContext;
  constructor(ctx: ToolContext) {
    this.ctx = ctx;
  }
  call<T>(tool: string, input: Record<string, unknown> = {}): T {
    const t0 = performance.now();
    const at = new Date().toISOString();
    try {
      const out = runTool(this.ctx, tool, input) as T;
      this.stages.push({ stage: 'tool', name: tool, at, ms: Math.round(performance.now() - t0), ok: true });
      this.outputs.push({ tool, input, output: out });
      return out;
    } catch (e) {
      this.stages.push({ stage: 'tool', name: tool, at, ms: Math.round(performance.now() - t0), ok: false, detail: (e as Error).message });
      throw e;
    }
  }
}

type Finding = Report['findings'][number];
const f = (claim: string, tool: string, detail: string, severity: Finding['severity'] = 'info'): Finding => ({ claim, evidence: [{ tool, detail }], severity });
const pct = (a: number, b: number) => (b === 0 ? null : Math.round(((a - b) * 1000) / Math.abs(b)) / 10);
const signedText = (minor: number, currency: string) => formatMoney(minor, currency, { signed: true });

function base(title: string, summary: string): Report {
  return { title, summary, findings: [], insufficientEvidence: null, suggestions: [], proposals: [], disclaimer: DISCLAIMER };
}

// ------------------------------------------------------------------ tasks

interface CashflowOut {
  currency: string;
  months: { month: string; income: M; expense: M; net: M }[];
}
interface CatOut {
  total: M;
  currency: string;
  categories: { categoryId: string; name: string; total: M; sharePercent: number | null }[];
}

function cashflowExplain(ev: Evidence, today: string): Report {
  const cf = ev.call<CashflowOut>('cashflow', {});
  const c = cf.currency;
  const complete = cf.months.filter((m) => m.month < monthOf(today));
  const active = complete.filter((m) => m.income.minor !== 0 || m.expense.minor !== 0);
  if (active.length < 2) {
    const r = base('Cash-flow explanation', 'There is not enough posted history to explain cash-flow changes.');
    r.insufficientEvidence = `Found ${active.length} complete month(s) with income or expenses; at least 2 are needed to compare.`;
    r.suggestions.push('Record a few weeks of transactions or import a bank CSV, then ask again.');
    return r;
  }
  const L = complete[complete.length - 1]!;
  const P = complete[complete.length - 2]!;
  const r = base(
    `Cash flow — ${L.month} vs ${P.month}`,
    `In ${L.month} you recorded ${L.income.text} of income and ${L.expense.text} of expenses, a net of ${L.net.text}. ` +
      `In ${P.month} the net was ${P.net.text}.`,
  );
  const dE = L.expense.minor - P.expense.minor;
  const dI = L.income.minor - P.income.minor;
  r.findings.push(f(`Expenses changed by ${signedText(dE, c)} (${pct(L.expense.minor, P.expense.minor) ?? '—'}%) month over month.`, 'cashflow', `${P.month}: ${P.expense.text} → ${L.month}: ${L.expense.text}`, dE > 0 ? 'notice' : 'info'));
  r.findings.push(f(`Income changed by ${signedText(dI, c)} (${pct(L.income.minor, P.income.minor) ?? '—'}%).`, 'cashflow', `${P.month}: ${P.income.text} → ${L.month}: ${L.income.text}`, dI < 0 ? 'notice' : 'info'));
  const lc = ev.call<CatOut>('category_totals', { from: monthStart(L.month), to: monthEnd(L.month), type: 'expense' });
  const pc = ev.call<CatOut>('category_totals', { from: monthStart(P.month), to: monthEnd(P.month), type: 'expense' });
  const names = new Map<string, string>();
  const diffs = new Map<string, number>();
  for (const x of lc.categories) {
    names.set(x.categoryId, x.name);
    diffs.set(x.categoryId, (diffs.get(x.categoryId) ?? 0) + x.total.minor);
  }
  for (const x of pc.categories) {
    names.set(x.categoryId, x.name);
    diffs.set(x.categoryId, (diffs.get(x.categoryId) ?? 0) - x.total.minor);
  }
  const drivers = [...diffs.entries()].filter(([, d]) => d !== 0).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
  for (const [id, d] of drivers) {
    const now = lc.categories.find((x) => x.categoryId === id)?.total.text ?? formatMoney(0, c);
    const before = pc.categories.find((x) => x.categoryId === id)?.total.text ?? formatMoney(0, c);
    r.findings.push(f(`${names.get(id)} moved by ${signedText(d, c)}.`, 'category_totals', `${P.month}: ${before} → ${L.month}: ${now}`, d > 0 ? 'notice' : 'info'));
  }
  const avgNet = Math.round(active.reduce((s, m) => s + m.net.minor, 0) / active.length);
  r.findings.push(f(`Average monthly net over ${active.length} complete month(s): ${formatMoney(avgNet, c)}.`, 'cashflow', active.map((m) => `${m.month} ${m.net.text}`).join(', ')));
  const cur = cf.months.find((m) => m.month === monthOf(today));
  if (cur) r.findings.push(f(`Month to date (${cur.month}): income ${cur.income.text}, expenses ${cur.expense.text}.`, 'cashflow', 'current month is partial'));
  return r;
}

function categorySummary(ev: Evidence, today: string): Report {
  const month = monthOf(today);
  const cur = ev.call<CatOut>('category_totals', { from: monthStart(month), to: today, type: 'expense' });
  const last = lastCompleteMonth(today);
  const prev = ev.call<CatOut>('category_totals', { from: monthStart(last), to: monthEnd(last), type: 'expense' });
  if (cur.categories.length === 0 && prev.categories.length === 0) {
    const r = base('Category spending', 'No categorised spending was found for this month or last month.');
    r.insufficientEvidence = 'No expense entries in the current or previous month.';
    return r;
  }
  const r = base(
    `Category spending — ${month} to date`,
    `Spending so far this month is ${cur.total.text} across ${cur.categories.length} categories; last month (${last}) totalled ${prev.total.text}.`,
  );
  for (const x of cur.categories.slice(0, 5)) {
    const p = prev.categories.find((y) => y.categoryId === x.categoryId);
    r.findings.push(f(`${x.name}: ${x.total.text} (${x.sharePercent ?? 0}% of this month's spending).`, 'category_totals', `last month ${p?.total.text ?? '—'}`));
  }
  return r;
}

interface UnusualOut {
  from: string;
  to: string;
  unusual: { entryId: string; date: string; description: string; category: string; amount: M; categoryMedian: M; timesMedian: number }[];
}
function unusualPatterns(ev: Evidence): Report {
  const u = ev.call<UnusualOut>('unusual_transactions', {});
  const r = base(`Unusual transactions ${u.from} → ${u.to}`, u.unusual.length ? `${u.unusual.length} expense line(s) were at least 3× their category's typical (median) size.` : 'No expense line was 3× or more above its category median in this period.');
  if (u.unusual.length === 0) {
    r.findings.push(f('No outliers under the 3× median rule.', 'unusual_transactions', 'rule: amount ≥ 3 × category median; categories with ≥4 entries'));
    return r;
  }
  for (const x of u.unusual.slice(0, 6)) {
    r.findings.push(f(`${x.date} — ${x.description} (${x.category}) was ${x.amount.text}, ${x.timesMedian}× the category median of ${x.categoryMedian.text}.`, 'unusual_transactions', `entry ${x.entryId}`, x.timesMedian >= 5 ? 'warning' : 'notice'));
  }
  r.suggestions.push('Open each flagged entry in the Ledger to confirm it is correct; reverse it if it was recorded by mistake.');
  return r;
}

interface BudgetOut {
  month: string;
  budgets: { categoryId: string; category: string; available: M; spent: M; remaining: M; usedPercent: number | null; status: string; rollover: boolean }[];
}
function budgetReview(ev: Evidence, today: string, space: Space): Report {
  const month = monthOf(today);
  const cur = ev.call<BudgetOut>('budgets_status', { month });
  if (cur.budgets.length === 0) {
    const r = base('Budget review', 'No budgets are set yet, so there is nothing to compare spending against.');
    r.insufficientEvidence = 'No budgets exist for this month.';
    r.suggestions.push('Create budgets for your largest expense categories on the Budgets page.');
    return r;
  }
  const last = lastCompleteMonth(today);
  const prev = ev.call<BudgetOut>('budgets_status', { month: last });
  const { y, m, d } = parseDate(today);
  const elapsed = Math.round((d * 1000) / daysInMonth(y, m)) / 10;
  const over = cur.budgets.filter((b) => b.status === 'over');
  const warn = cur.budgets.filter((b) => b.status === 'warning');
  const r = base(
    `Budget review — ${month}`,
    `${cur.budgets.length} budgets: ${over.length} over, ${warn.length} at warning level (≥80%), ${cur.budgets.length - over.length - warn.length} on track. ${elapsed}% of the month has elapsed.`,
  );
  for (const b of cur.budgets) {
    const used = b.usedPercent ?? 0;
    if (b.status === 'over') r.findings.push(f(`${b.category} is over budget: spent ${b.spent.text} of ${b.available.text}.`, 'budgets_status', `${month} used ${used}%`, 'warning'));
    else if (b.status === 'warning') r.findings.push(f(`${b.category} has used ${used}% of ${b.available.text} with ${b.remaining.text} left.`, 'budgets_status', `${month}; ${elapsed}% of month elapsed`, 'notice'));
    else if (used > elapsed + 15) r.findings.push(f(`${b.category} is pacing ahead: ${used}% used vs ${elapsed}% of the month elapsed.`, 'budgets_status', `spent ${b.spent.text} of ${b.available.text}`, 'notice'));
  }
  // Suggest a budget proposal where last month was also over budget.
  const proposals: ProposalInput[] = [];
  for (const b of cur.budgets) {
    const p = prev.budgets.find((x) => x.categoryId === b.categoryId);
    if (p && p.status === 'over' && b.status !== 'ok') {
      const acct = space.account(b.categoryId);
      if (!acct) continue;
      const unit = 50_000; // round up to a tidy 500.00 in the currency's minor units
      const target = Math.ceil(Math.max(p.spent.minor, b.available.minor) / unit) * unit;
      proposals.push({
        kind: 'budget',
        categoryId: b.categoryId,
        month,
        amount: toDecimalString(target, acct.currency),
        rollover: b.rollover,
        rationale: `${b.category} exceeded its budget in ${last} (spent ${p.spent.text} of ${p.available.text}) and is ${b.status} again in ${month}. Proposed: last month's actual, rounded up.`,
      });
      r.findings.push(f(`${b.category} was also over budget last month (${p.spent.text} of ${p.available.text}).`, 'budgets_status', `${last}`, 'warning'));
    }
  }
  r.proposals = proposals.slice(0, 3);
  if (r.proposals.length) r.suggestions.push('Review the proposed budget adjustments in the Council; nothing changes unless you approve them.');
  if (r.findings.length === 0) r.findings.push(f('All budgets are within their limits and pacing normally.', 'budgets_status', `${month}`));
  return r;
}

interface GoalsOut {
  goals: { id: string; name: string; target: M; allocated: M; remaining: M; progressPercent: number; stage: string; deadline: string | null; monthsLeft: number | null; monthlyNeeded: M | null }[];
}
function goalCheck(ev: Evidence, today: string): Report {
  const g = ev.call<GoalsOut>('goals_status', {});
  if (g.goals.length === 0) {
    const r = base('Savings goals', 'No savings goals exist yet.');
    r.insufficientEvidence = 'No active goals.';
    r.suggestions.push('Create a goal in the Savings Garden to start earmarking money.');
    return r;
  }
  const last = lastCompleteMonth(today);
  const cf = ev.call<CashflowOut>('cashflow', { fromMonth: monthOf(addDays(`${last}-01`, -62)), toMonth: last });
  const c = cf.currency;
  const active = cf.months.filter((m) => m.income.minor !== 0 || m.expense.minor !== 0);
  const avgNet = active.length ? Math.round(active.reduce((s, m) => s + m.net.minor, 0) / active.length) : null;
  const needed = g.goals.reduce((s, x) => s + (x.monthlyNeeded?.minor ?? 0), 0);
  const r = base(
    'Savings goals check',
    `${g.goals.length} goal(s). Meeting every deadline needs about ${formatMoney(needed, c)} per month of new earmarks` +
      (avgNet === null ? '.' : `; your average monthly net over the last ${active.length} complete month(s) was ${formatMoney(avgNet, c)}.`),
  );
  for (const x of g.goals) {
    const sev = x.stage === 'complete' ? 'info' : x.monthsLeft !== null && x.monthsLeft <= 2 && x.progressPercent < 80 ? 'warning' : 'info';
    r.findings.push(
      f(
        `${x.name}: ${x.allocated.text} of ${x.target.text} (${x.progressPercent}%, stage ${x.stage})` +
          (x.monthlyNeeded ? `; needs ${x.monthlyNeeded.text}/month for ${x.monthsLeft} month(s).` : '.'),
        'goals_status',
        x.deadline ? `deadline ${x.deadline}` : 'no deadline',
        sev,
      ),
    );
  }
  if (avgNet !== null) {
    r.findings.push(
      f(
        needed <= avgNet ? 'Required monthly earmarks fit within your recent average net cash flow.' : 'Required monthly earmarks exceed your recent average net cash flow.',
        'cashflow',
        `needed ${formatMoney(needed, c)} vs average net ${formatMoney(avgNet, c)}`,
        needed <= avgNet ? 'info' : 'warning',
      ),
    );
  } else r.insufficientEvidence = 'No complete months of cash flow to compare goal needs against.';
  return r;
}

function monthlyReport(ev: Evidence, today: string, space: Space): Report {
  const s = ev.call<{ netWorth: M; liquid: M; liabilities: M; monthIncome: M; monthExpense: M; savingsRatePercent: number | null; month: string }>('get_snapshot', {});
  const cash = cashflowExplain(ev, today);
  const budgets = budgetReview(ev, today, space);
  const goals = goalCheck(ev, today);
  const unusual = unusualPatterns(ev);
  const r = base(
    `Monthly report — ${s.month}`,
    `Net worth ${s.netWorth.text} (liquid ${s.liquid.text}, liabilities ${s.liabilities.text}). Month to date: income ${s.monthIncome.text}, expenses ${s.monthExpense.text}` +
      (s.savingsRatePercent === null ? '.' : `, savings rate ${s.savingsRatePercent}%.`),
  );
  r.findings = [...cash.findings.slice(0, 3), ...budgets.findings.slice(0, 3), ...goals.findings.slice(0, 3), ...unusual.findings.slice(0, 2)].slice(0, 12);
  r.suggestions = [...budgets.suggestions, ...unusual.suggestions].slice(0, 5);
  r.proposals = budgets.proposals;
  const gaps = [cash.insufficientEvidence, budgets.insufficientEvidence, goals.insufficientEvidence].filter(Boolean);
  r.insufficientEvidence = gaps.length ? gaps.join(' ') : null;
  return r;
}

interface EntryOut {
  id: string;
  date: string;
  description: string;
  kind: string;
  source: string;
  amount: M;
  reversedBy: string | null;
  reverses: string | null;
  lines: { account: string; accountType: string; side: 'debit' | 'credit'; amount: M }[];
}
const EFFECT: Record<string, Record<'debit' | 'credit', string>> = {
  asset: { debit: 'increases this asset', credit: 'decreases this asset' },
  liability: { debit: 'reduces what you owe', credit: 'increases what you owe' },
  equity: { debit: 'reduces equity', credit: 'increases equity' },
  income: { debit: 'reduces recorded income', credit: 'records income' },
  expense: { debit: 'records spending in this category', credit: 'reduces recorded spending' },
};
function explainEntry(ev: Evidence, entryId: string | undefined): Report {
  if (!entryId) {
    const r = base('Explain an entry', 'No entry was specified.');
    r.insufficientEvidence = 'Provide an entry id (e.g. from the Ledger).';
    return r;
  }
  let e: EntryOut;
  try {
    e = ev.call<EntryOut>('get_entry', { entryId });
  } catch {
    const r = base('Explain an entry', `Entry ${entryId} was not found.`);
    r.insufficientEvidence = 'The entry does not exist in this space.';
    return r;
  }
  const r = base(`Entry ${e.id}`, `"${e.description}" on ${e.date} is a ${e.kind} entry of ${e.amount.text} (source: ${e.source}). Debits equal credits, as in every MIDAS entry.`);
  for (const l of e.lines) {
    r.findings.push(f(`${l.side === 'debit' ? 'Debit' : 'Credit'} ${l.account} ${l.amount.text} — ${EFFECT[l.accountType]?.[l.side] ?? ''}.`, 'get_entry', `${l.accountType} account`));
  }
  if (e.reversedBy) r.findings.push(f(`This entry was cancelled by reversal ${e.reversedBy}; its net effect on balances is zero.`, 'get_entry', 'reversal link', 'notice'));
  if (e.reverses) r.findings.push(f(`This entry reverses ${e.reverses}.`, 'get_entry', 'reversal link'));
  if (e.kind === 'transfer') r.suggestions.push('Transfers move money between your own accounts and are excluded from income and spending totals.');
  return r;
}

interface ScenarioOut {
  name: string;
  currency: string;
  endLiquid: M;
  endNetWorth: M;
  minLiquid: M;
  minLiquidMonth: string;
  dataSufficient: boolean;
}
function scenarioCompare(ev: Evidence, params: TaskParams): Report {
  let specs = params.specs as Record<string, unknown>[] | undefined;
  if (!specs?.length) {
    const b = ev.call<{ averageMonthlyIncome: M; averageMonthlyExpenseByCategory: { categoryId: string; name: string }[]; dataSufficient: boolean }>('forecast_baseline', {});
    const rent = b.averageMonthlyExpenseByCategory.find((x) => /rent/i.test(x.name));
    specs = [{ name: 'Baseline', months: 12 }];
    if (rent) specs.push({ name: 'Rent +15%', months: 12, expenseChanges: [{ categoryId: rent.categoryId, changeBp: 1500, fromMonthOffset: 0 }] });
    specs.push({ name: 'Income −10%', months: 12, recurringChanges: [{ label: 'Income reduction', monthlyAmount: -Math.round(b.averageMonthlyIncome.minor / 10), fromMonthOffset: 0 }] });
  }
  const results = specs.slice(0, 4).map((spec) => ev.call<ScenarioOut>('run_scenario', { spec }));
  const baseR = results[0]!;
  const r = base(
    'Scenario comparison (12-month projection)',
    `Baseline "${baseR.name}" ends with ${baseR.endLiquid.text} in liquid funds. Projections extrapolate your recent averages and are not guarantees.`,
  );
  if (!baseR.dataSufficient) r.insufficientEvidence = 'Limited history: projections rest on very few months of data.';
  for (const x of results) {
    const diff = x.endLiquid.minor - baseR.endLiquid.minor;
    r.findings.push(
      f(
        `${x.name}: liquid funds end at ${x.endLiquid.text}${x === baseR ? '' : ` (${signedText(diff, x.currency)} vs baseline)`}; lowest point ${x.minLiquid.text} in ${x.minLiquidMonth}.`,
        'run_scenario',
        `net worth ends at ${x.endNetWorth.text}`,
        x.minLiquid.minor < 0 ? 'warning' : diff < 0 ? 'notice' : 'info',
      ),
    );
  }
  return r;
}

/** Keyword router for free-text questions. Unknown questions get an honest "insufficient evidence". */
export function routeQuestion(q: string): AnalystTask | null {
  const s = q.toLowerCase();
  const entry = /\bje_[0-9a-z]{10,}\b/i.exec(q);
  if (entry) return 'explain_entry';
  if (/unusual|anomal|spike|outlier|weird|suspicious/.test(s)) return 'unusual_patterns';
  if (/budget|overspen|over budget|limit/.test(s)) return 'budget_review';
  if (/goal|saving|earmark|garden/.test(s)) return 'goal_check';
  if (/what if|what happens|scenario|forecast|project|rent increase|if rent/.test(s)) return 'scenario_compare';
  if (/cash ?flow|net |income|earn|change|month over month|why .*(spend|expens)/.test(s)) return 'cashflow_explain';
  if (/categor|spend|spent|where .*money|expens/.test(s)) return 'category_summary';
  if (/report|summary|overview|how am i doing/.test(s)) return 'monthly_report';
  return null;
}

export function runAnalyst(space: Space, task: AnalystTask, params: TaskParams, ev: Evidence): Report {
  const today = ev.ctx.today;
  switch (task) {
    case 'cashflow_explain':
      return cashflowExplain(ev, today);
    case 'category_summary':
      return categorySummary(ev, today);
    case 'unusual_patterns':
      return unusualPatterns(ev);
    case 'budget_review':
      return budgetReview(ev, today, space);
    case 'goal_check':
      return goalCheck(ev, today);
    case 'monthly_report':
      return monthlyReport(ev, today, space);
    case 'explain_entry':
      return explainEntry(ev, params.entryId);
    case 'scenario_compare':
      return scenarioCompare(ev, params);
    case 'question': {
      const q = (params.question ?? '').trim();
      const routed = q ? routeQuestion(q) : null;
      if (!routed) {
        const r = base('Question', q ? `MIDAS Analyst could not map "${q.slice(0, 120)}" to an analysis it can compute.` : 'No question was asked.');
        r.insufficientEvidence =
          'The deterministic analyst only answers questions about cash flow, categories, budgets, goals, unusual transactions, scenarios or a specific entry. It will not guess.';
        r.suggestions.push('Try: "Why did my spending change?", "Am I over budget?", "What if rent rises 15%?"');
        return r;
      }
      const entry = /\bje_[0-9A-Za-z]{10,}\b/.exec(q)?.[0];
      const r = runAnalyst(space, routed, { ...params, entryId: params.entryId ?? entry }, ev);
      r.summary = `Interpreted as: ${routed.replace(/_/g, ' ')}. ${r.summary}`;
      return r;
    }
  }
}

/** Which tools an evidence pack for a model should include, per task. */
export function evidenceToolsFor(task: AnalystTask, params: TaskParams, today: string): { tool: string; input: Record<string, unknown> }[] {
  const month = monthOf(today);
  const last = lastCompleteMonth(today);
  switch (task) {
    case 'cashflow_explain':
      return [
        { tool: 'cashflow', input: {} },
        { tool: 'category_totals', input: { from: monthStart(last), to: monthEnd(last) } },
      ];
    case 'category_summary':
      return [{ tool: 'category_totals', input: { from: monthStart(month), to: today } }];
    case 'unusual_patterns':
      return [{ tool: 'unusual_transactions', input: {} }];
    case 'budget_review':
      return [
        { tool: 'budgets_status', input: { month } },
        { tool: 'budgets_status', input: { month: last } },
      ];
    case 'goal_check':
      return [
        { tool: 'goals_status', input: {} },
        { tool: 'cashflow', input: {} },
      ];
    case 'explain_entry':
      return params.entryId ? [{ tool: 'get_entry', input: { entryId: params.entryId } }] : [];
    case 'scenario_compare':
      return [{ tool: 'forecast_baseline', input: {} }];
    case 'monthly_report':
    case 'question':
      return [
        { tool: 'get_snapshot', input: {} },
        { tool: 'cashflow', input: {} },
        { tool: 'category_totals', input: { from: monthStart(month), to: today } },
        { tool: 'budgets_status', input: { month } },
        { tool: 'goals_status', input: {} },
      ];
  }
}
