/**
 * Bounded, deterministic finance tools shared by the MCP server, the deterministic analyst and
 * the Ollama evidence pack. Every figure is computed by the MIDAS engine — assistants never
 * recompute totals themselves. Read tools never write. The three `propose_*` tools only create
 * *pending* proposals that the owner must approve in the MIDAS UI.
 */
import { z } from 'zod';
import { addDays, addMonthsToMonth, monthEnd, monthOf, monthsBetween, monthStart } from '../core/dates.ts';
import { ScenarioSpecSchema } from '../core/forecast.ts';
import { formatMoney } from '../core/money.ts';
import { categoryTotals, monthlyFlows, snapshot, unusualTransactions } from '../db/analytics.ts';
import { budgetStatus, dueOccurrences, listGoals } from '../db/planning.ts';
import { portfolioSummary } from '../db/portfolio.ts';
import { buildBaseline, runScenario } from '../db/scenarios.ts';
import type { Actor, Entry, Space } from '../db/space.ts';
import { createProposal } from './proposals.ts';

export interface ToolContext {
  space: Space;
  today: string;
  /** Who is calling: 'mcp:<client>', 'ollama:<model>', 'analyst'. Recorded on proposals. */
  origin: string;
  actor?: Actor;
  /** Whether run_scenario should emit a city event (MCP: yes; internal evidence gathering: no). */
  emitEvents?: boolean;
}

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  input: S;
  run: (ctx: ToolContext, input: z.output<S>) => unknown;
}

const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM');
const zId = z.string().trim().min(3).max(64).regex(/^[A-Za-z0-9_-]+$/);

/** Money value: exact minor units plus a display string. */
export function money(minor: number, currency: string) {
  return { minor, text: formatMoney(minor, currency) };
}

function compactEntry(e: Entry) {
  return {
    id: e.id,
    date: e.date,
    description: e.description,
    kind: e.kind,
    source: e.source,
    amount: money(e.gross, e.currency),
    reversedBy: e.reversedById,
    reverses: e.reversesId,
    lines: e.lines.map((l) => ({
      account: l.accountName,
      accountId: l.accountId,
      accountType: l.accountType,
      side: l.amount > 0 ? 'debit' : 'credit',
      amount: money(Math.abs(l.amount), l.currency),
    })),
  };
}

function def<S extends z.ZodType>(d: ToolDef<S>): ToolDef<S> {
  return d;
}

export const TOOLS = [
  def({
    name: 'list_accounts',
    title: 'List accounts',
    description: 'All ledger accounts (assets, liabilities, equity, income and expense categories) with current natural-sign balances.',
    readOnly: true,
    input: z.object({ includeArchived: z.boolean().default(false) }),
    run: ({ space }, i) => {
      const bal = space.balances();
      return {
        baseCurrency: space.baseCurrency,
        accounts: space
          .accounts(i.includeArchived)
          .map((a) => ({ id: a.id, name: a.name, type: a.type, subtype: a.subtype, currency: a.currency, archived: a.archived, balance: money(bal.get(a.id) ?? 0, a.currency) })),
      };
    },
  }),
  def({
    name: 'get_snapshot',
    title: 'Financial snapshot',
    description: 'Net worth, liquid funds, investments, liabilities and this month’s income/expense as of today (base currency).',
    readOnly: true,
    input: z.object({ asOf: zDate.optional() }),
    run: ({ space, today }, i) => {
      const s = snapshot(space, i.asOf ?? today);
      const c = s.currency;
      return {
        asOf: s.asOf,
        currency: c,
        netWorth: money(s.netWorth, c),
        liquid: money(s.liquid, c),
        investments: money(s.investments, c),
        liabilities: money(s.liabilities, c),
        month: s.month,
        monthIncome: money(s.monthIncome, c),
        monthExpense: money(s.monthExpense, c),
        monthNet: money(s.monthNet, c),
        savingsRatePercent: s.savingsRateBp === null ? null : s.savingsRateBp / 100,
        otherCurrencies: s.otherCurrencies,
        note: 'Month figures are month-to-date. Transfers between own accounts are excluded from income and expense.',
      };
    },
  }),
  def({
    name: 'cashflow',
    title: 'Monthly cash flow',
    description: 'Income, expense and net per month (transfers excluded, reversals netted). At most 36 months.',
    readOnly: true,
    input: z.object({ fromMonth: zMonth.optional(), toMonth: zMonth.optional() }),
    run: ({ space, today }, i) => {
      const to = i.toMonth ?? monthOf(today);
      const from = i.fromMonth ?? addMonthsToMonth(to, -5);
      if (from > to) throw new Error('fromMonth must not be after toMonth');
      if (monthsBetween(from, to) > 35) throw new Error('At most 36 months per request');
      const c = space.baseCurrency;
      return {
        currency: c,
        months: monthlyFlows(space, from, to).map((f) => ({ month: f.month, income: money(f.income, c), expense: money(f.expense, c), net: money(f.net, c) })),
        currentMonthIsPartial: to === monthOf(today),
      };
    },
  }),
  def({
    name: 'category_totals',
    title: 'Category totals',
    description: 'Totals per income or expense category for a date range (inclusive), largest first.',
    readOnly: true,
    input: z.object({ from: zDate.optional(), to: zDate.optional(), type: z.enum(['income', 'expense']).default('expense') }),
    run: ({ space, today }, i) => {
      const from = i.from ?? monthStart(monthOf(today));
      const to = i.to ?? today;
      const c = space.baseCurrency;
      const rows = categoryTotals(space, from, to, i.type);
      const total = rows.reduce((s, r) => s + r.total, 0);
      return {
        from,
        to,
        type: i.type,
        currency: c,
        total: money(total, c),
        categories: rows.slice(0, 40).map((r) => ({
          categoryId: r.accountId,
          name: r.name,
          total: money(r.total, c),
          entries: r.count,
          sharePercent: total > 0 ? Math.round((r.total * 1000) / total) / 10 : null,
        })),
      };
    },
  }),
  def({
    name: 'search_entries',
    title: 'Search journal entries',
    description: 'Search posted journal entries by text, date range or account. Returns at most 50 entries, newest first.',
    readOnly: true,
    input: z.object({
      query: z.string().max(100).optional(),
      from: zDate.optional(),
      to: zDate.optional(),
      accountId: zId.optional(),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    run: ({ space }, i) => {
      const r = space.listEntries({ search: i.query, from: i.from, to: i.to, accountId: i.accountId, limit: i.limit });
      return { total: r.total, returned: r.entries.length, entries: r.entries.map(compactEntry) };
    },
  }),
  def({
    name: 'get_entry',
    title: 'Get journal entry',
    description: 'One journal entry with every debit/credit line, provenance and reversal links.',
    readOnly: true,
    input: z.object({ entryId: zId }),
    run: ({ space }, i) => {
      const e = space.entry(i.entryId);
      if (!e) throw new Error('Entry not found');
      return { ...compactEntry(e), payee: e.payee, memo: e.memo, createdAt: e.createdAt, postedAt: e.postedAt, importBatchId: e.importBatchId, recurringId: e.recurringId, proposalId: e.proposalId };
    },
  }),
  def({
    name: 'budgets_status',
    title: 'Budget status',
    description: 'Budget vs actual per category for a month, including rollover carry. Status is ok / warning (≥80%) / over.',
    readOnly: true,
    input: z.object({ month: zMonth.optional() }),
    run: ({ space, today }, i) => {
      const month = i.month ?? monthOf(today);
      return {
        month,
        budgets: budgetStatus(space, month).map((b) => ({
          categoryId: b.categoryId,
          category: b.categoryName,
          available: money(b.available, b.currency),
          base: money(b.base, b.currency),
          carry: money(b.carry, b.currency),
          spent: money(b.spent, b.currency),
          remaining: money(b.remaining, b.currency),
          usedPercent: b.ratioBp === null ? null : b.ratioBp / 100,
          status: b.status,
          rollover: b.rollover,
        })),
      };
    },
  }),
  def({
    name: 'goals_status',
    title: 'Savings goals',
    description: 'Savings goals (earmarks of existing assets): target, allocated, progress, deadline and monthly amount needed.',
    readOnly: true,
    input: z.object({}),
    run: ({ space, today }) => ({
      note: 'Goals earmark existing balances; they do not move money or change net worth.',
      goals: listGoals(space, false, today).map((g) => ({
        id: g.id,
        name: g.name,
        target: money(g.target, g.currency),
        allocated: money(g.allocated, g.currency),
        remaining: money(g.remaining, g.currency),
        progressPercent: g.progressBp / 100,
        stage: g.stage,
        deadline: g.deadline,
        monthsLeft: g.monthsLeft,
        monthlyNeeded: g.monthlyNeeded === null ? null : money(g.monthlyNeeded, g.currency),
        earmarkedAccount: g.accountName,
      })),
    }),
  }),
  def({
    name: 'recurring_upcoming',
    title: 'Upcoming scheduled items',
    description: 'Scheduled (not yet posted) recurring occurrences due within the next N days (max 90).',
    readOnly: true,
    input: z.object({ days: z.number().int().min(0).max(90).default(30) }),
    run: ({ space, today }, i) => ({
      today,
      note: 'These are schedules, not posted transactions.',
      upcoming: dueOccurrences(space, today, i.days)
        .slice(0, 60)
        .map((d) => ({ name: d.name, dueDate: d.dueDate, type: d.opType, amount: money(d.amount, d.currency), overdue: d.overdue, autoPost: d.autoPost })),
    }),
  }),
  def({
    name: 'unusual_transactions',
    title: 'Unusual transactions',
    description: 'Expense lines at least 3× their category median over the period (categories with ≥4 entries).',
    readOnly: true,
    input: z.object({ from: zDate.optional(), to: zDate.optional() }),
    run: ({ space, today }, i) => {
      const from = i.from ?? monthStart(addMonthsToMonth(monthOf(today), -5));
      const to = i.to ?? today;
      const c = space.baseCurrency;
      return {
        from,
        to,
        rule: 'amount ≥ 3 × category median',
        unusual: unusualTransactions(space, from, to).map((u) => ({
          entryId: u.entryId,
          date: u.date,
          description: u.description,
          category: u.category,
          amount: money(u.amount, c),
          categoryMedian: money(u.median, c),
          timesMedian: u.ratio,
        })),
      };
    },
  }),
  def({
    name: 'forecast_baseline',
    title: 'Forecast baseline',
    description: 'The historical baseline used by forecasts: trailing average income and expense per category, liquid funds and liabilities.',
    readOnly: true,
    input: z.object({ lookbackMonths: z.number().int().min(1).max(36).default(6) }),
    run: ({ space, today }, i) => {
      const b = buildBaseline(space, { today, lookbackMonths: i.lookbackMonths });
      const c = b.baseline.currency;
      return {
        lookbackMonths: b.lookbackMonths,
        historyFrom: b.historyFrom,
        historyTo: b.historyTo,
        dataSufficient: b.dataSufficient,
        startLiquid: money(b.baseline.startLiquid, c),
        startNetWorth: money(b.baseline.startNetWorth, c),
        averageMonthlyIncome: money(b.baseline.baseIncome, c),
        averageMonthlyExpenseByCategory: b.baseline.baseExpenseByCategory.map((x) => ({ categoryId: x.id, name: x.name, monthly: money(x.monthly, c) })),
        historyExpenseStdDev: money(b.baseline.historyExpenseStdDev, c),
      };
    },
  }),
  def({
    name: 'run_scenario',
    title: 'Run a what-if scenario',
    description:
      'Deterministic projection of liquid funds and net worth under explicit assumptions. Amounts in the spec are integer MINOR units (paise/cents); percentages in basis points (1500 = 15%). Never modifies the ledger.',
    readOnly: true,
    input: z.object({ spec: ScenarioSpecSchema }),
    run: ({ space, today, emitEvents }, i) => {
      const { result, baseline } = runScenario(space, i.spec, { today, emit: !!emitEvents });
      const c = result.currency;
      const s = result.summary;
      const rows = result.rows;
      return {
        name: result.name,
        currency: c,
        dataSufficient: baseline.dataSufficient,
        months: rows.length,
        endLiquid: money(s.endLiquid, c),
        endNetWorth: money(s.endNetWorth, c),
        totalIncome: money(s.totalIncome, c),
        totalExpense: money(s.totalExpense, c),
        minLiquid: money(s.minLiquid, c),
        minLiquidMonth: s.minLiquidMonth,
        monthsToSavingsTarget: s.monthsToSavingsTarget,
        emergencyFundCoverageMonths: s.emergencyFundCoverageMonths,
        debtPayoff: s.debtPayoff,
        sensitivity: result.sensitivity,
        assumptions: result.assumptions,
        path: rows.filter((_, idx) => idx % Math.max(1, Math.ceil(rows.length / 12)) === 0 || idx === rows.length - 1).map((r) => ({ month: r.month, liquid: money(r.liquid, c), netWorth: money(r.netWorth, c) })),
        disclaimer: result.disclaimer,
      };
    },
  }),
  def({
    name: 'portfolio_summary',
    title: 'Portfolio summary',
    description: 'Manually tracked holdings valued only at user-entered prices (never live or estimated), with allocation by asset class.',
    readOnly: true,
    input: z.object({}),
    run: ({ space, today }) => {
      const p = portfolioSummary(space, today);
      const c = p.currency;
      return {
        currency: c,
        marketValue: money(p.marketValue, c),
        costBasisPriced: money(p.costBasisPriced, c),
        unrealized: money(p.unrealized, c),
        unrealizedPercent: p.unrealizedBp === null ? null : p.unrealizedBp / 100,
        realized: money(p.realized, c),
        pricedHoldings: p.pricedCount,
        unpricedHoldings: p.unpricedCount,
        allocation: p.allocation.map((a) => ({ assetClass: a.key, value: money(a.value, c), percent: a.bp / 100 })),
        note: p.note,
      };
    },
  }),
  def({
    name: 'audit_trail',
    title: 'Audit trail',
    description: 'Recent audit-log records (append-only), optionally for one entity id. At most 50.',
    readOnly: true,
    input: z.object({ entityId: z.string().max(80).optional(), limit: z.number().int().min(1).max(50).default(20) }),
    run: ({ space }, i) => ({ audit: space.auditLog({ entityId: i.entityId, limit: i.limit }) }),
  }),
  // ------------------------------------------------------------------ proposal tools (write → pending only)
  def({
    name: 'propose_transaction',
    title: 'Propose a transaction (requires approval)',
    description:
      'Creates a PENDING proposal to record an income, expense, transfer, borrowing or repayment. Nothing is posted until the owner approves it in the MIDAS UI. Amounts are decimal strings (e.g. "450.50").',
    readOnly: false,
    input: z.object({
      operation: z.record(z.string(), z.unknown()).describe('Operation object: {type, date, description, amount, accountId/categoryId | fromAccountId/toAccountId | liabilityId/accountId}'),
      rationale: z.string().max(600).optional(),
    }),
    run: (ctx, i) => proposalOut(createProposal(ctx.space, { kind: 'post_entry', operation: i.operation, rationale: i.rationale }, { origin: ctx.origin, actor: ctx.actor })),
  }),
  def({
    name: 'propose_recategorization',
    title: 'Propose a re-categorisation (requires approval)',
    description:
      'Creates a PENDING proposal to move an entry to a different income/expense category. On approval MIDAS posts a reversal plus a corrected entry; history is never edited.',
    readOnly: false,
    input: z.object({ entryId: zId, newCategoryId: zId, reason: z.string().max(600).optional() }),
    run: (ctx, i) =>
      proposalOut(createProposal(ctx.space, { kind: 'recategorize', entryId: i.entryId, newCategoryId: i.newCategoryId, rationale: i.reason }, { origin: ctx.origin, actor: ctx.actor })),
  }),
  def({
    name: 'propose_budget',
    title: 'Propose a budget change (requires approval)',
    description: 'Creates a PENDING proposal to set a monthly budget for an expense category from a given month. Amount is a decimal string.',
    readOnly: false,
    input: z.object({ categoryId: zId, month: zMonth, amount: z.string().max(32), rollover: z.boolean().default(false), reason: z.string().max(600).optional() }),
    run: (ctx, i) =>
      proposalOut(
        createProposal(ctx.space, { kind: 'budget', categoryId: i.categoryId, month: i.month, amount: i.amount, rollover: i.rollover, rationale: i.reason }, { origin: ctx.origin, actor: ctx.actor }),
      ),
  }),
] as const;

function proposalOut(p: ReturnType<typeof createProposal>) {
  return { proposalId: p.id, status: p.status, preview: p.preview, note: 'Pending — the owner must approve this in the MIDAS AI Council before anything changes.' };
}

export type ToolName = (typeof TOOLS)[number]['name'];

export function findTool(name: string): ToolDef | undefined {
  return (TOOLS as readonly ToolDef[]).find((t) => t.name === name);
}

/** Validate input and run a tool by name. */
export function runTool(ctx: ToolContext, name: string, input: unknown = {}): unknown {
  const t = findTool(name);
  if (!t) throw new Error(`Unknown tool: ${name}`);
  return t.run(ctx, t.input.parse(input ?? {}));
}

export function toolCatalog() {
  return (TOOLS as readonly ToolDef[]).map((t) => ({ name: t.name, title: t.title, description: t.description, readOnly: t.readOnly }));
}

/** Helper used by the analyst: last complete month for a given day. */
export function lastCompleteMonth(today: string): string {
  return addMonthsToMonth(monthOf(today), -1);
}

export { addDays, monthEnd, monthStart };
