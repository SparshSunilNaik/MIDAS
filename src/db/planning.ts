/**
 * Budgets, savings goals and recurring schedules.
 *
 * Budget formula for category C in month M:
 *   base(M)      = amount of the budget row for C with the latest start_month ≤ M
 *   carry(M)     = rollover ? available(M−1) − spent(M−1) : 0     (carry may be negative)
 *   available(M) = base(M) + carry(M)
 *   spent(M)     = natural expense change of C during M (reversals net out; transfers never count)
 *   remaining(M) = available(M) − spent(M)
 *   status       = 'over' if spent > available, 'warning' if spent ≥ 80% of available, else 'ok'
 *
 * Savings goals are EARMARKS of existing assets, not separate ledger accounts. Contributing to
 * a goal does not move money and does not change net worth; it reserves part of an asset
 * account's balance. Total earmarks against an account may not exceed that account's balance.
 */
import type { District } from '../core/city.ts';
import { addDays, addMonths, addMonthsToMonth, daysBetween, isValidTimeZone, monthEnd, monthOf, monthsBetween, monthStart, parseDate, todayIn } from '../core/dates.ts';
import { newId } from '../core/ids.ts';
import { isValidDate, LedgerError, type Operation, operationToDraft } from '../core/ledger.ts';
import { assertMinor, assertWithinCeiling } from '../core/money.ts';
import { categoryMonthly } from './analytics.ts';
import type { Actor, PostResult, Space } from './space.ts';
import { all, get, nowIso, run, tx } from './sqlite.ts';

// ============================================================================ budgets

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

interface BudgetRow {
  id: string;
  category_id: string;
  start_month: string;
  amount_minor: number;
  currency: string;
  rollover: number;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function setBudget(space: Space, input: { categoryId: string; month: string; amount: number; rollover?: boolean }, actor: Actor = 'user') {
  const cat = space.account(input.categoryId);
  if (!cat || cat.type !== 'expense') throw new LedgerError('invalid_category', 'Budgets apply to expense categories');
  if (!MONTH_RE.test(input.month)) throw new LedgerError('invalid_month', 'Month must be YYYY-MM');
  assertMinor(input.amount);
  assertWithinCeiling(input.amount, 'Budget');
  if (input.amount < 0) throw new LedgerError('invalid_amount', 'Budget cannot be negative');
  return tx(space.db, () => {
    const existing = get<BudgetRow>(space.db, 'SELECT * FROM budgets WHERE category_id = ? AND start_month = ?', input.categoryId, input.month);
    if (existing) {
      run(space.db, 'UPDATE budgets SET amount_minor = ?, rollover = ? WHERE id = ?', input.amount, input.rollover ? 1 : 0, existing.id);
    } else {
      run(
        space.db,
        'INSERT INTO budgets (id, category_id, start_month, amount_minor, currency, rollover, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        newId('bud'),
        input.categoryId,
        input.month,
        input.amount,
        cat.currency,
        input.rollover ? 1 : 0,
        nowIso(),
      );
    }
    space.audit(actor, 'budget.set', 'budget', input.categoryId, { month: input.month, amount: input.amount, rollover: !!input.rollover, before: existing ?? null });
    return budgetStatus(space, input.month).find((b) => b.categoryId === input.categoryId)!;
  });
}

export function budgetStatus(space: Space, month: string): BudgetStatus[] {
  const rows = all<BudgetRow & { name: string }>(
    space.db,
    'SELECT b.*, a.name FROM budgets b JOIN accounts a ON a.id = b.category_id WHERE b.start_month <= ? ORDER BY b.start_month',
    month,
  );
  if (rows.length === 0) return [];
  const byCat = new Map<string, (BudgetRow & { name: string })[]>();
  for (const r of rows) byCat.set(r.category_id, [...(byCat.get(r.category_id) ?? []), r]);
  const earliest = rows.reduce((m, r) => (r.start_month < m ? r.start_month : m), month);
  const spentMap = categoryMonthly(space, earliest, month, 'expense');
  const out: BudgetStatus[] = [];
  for (const [catId, list] of byCat) {
    const start = list[0]!.start_month;
    const effective = (m: string) => [...list].reverse().find((r) => r.start_month <= m)!;
    let carry = 0;
    let state = { base: 0, available: 0, spent: 0, rollover: false };
    for (let i = 0; i <= monthsBetween(start, month); i++) {
      const m = addMonthsToMonth(start, i);
      const row = effective(m);
      const base = row.amount_minor;
      const rollover = !!row.rollover;
      if (!rollover) carry = 0;
      const available = base + carry;
      const spent = spentMap.get(catId)?.get(m) ?? 0;
      state = { base, available, spent, rollover };
      if (m !== month) carry = rollover ? available - spent : 0;
    }
    const { base, available, spent, rollover } = state;
    const usedCarry = available - base;
    const ratioBp = available > 0 ? Math.round((spent * 10_000) / available) : spent > 0 ? null : 0;
    const status: BudgetStatus['status'] = spent > available ? 'over' : available > 0 && spent * 10 >= available * 8 ? 'warning' : 'ok';
    out.push({
      categoryId: catId,
      categoryName: list[0]!.name,
      currency: list[0]!.currency,
      month,
      base,
      carry: usedCarry,
      available,
      spent,
      remaining: available - spent,
      ratioBp,
      status,
      rollover,
      startMonth: start,
    });
  }
  return out.sort((a, b) => a.categoryName.localeCompare(b.categoryName));
}

export function deleteBudget(space: Space, categoryId: string, actor: Actor = 'user') {
  return tx(space.db, () => {
    const n = run(space.db, 'DELETE FROM budgets WHERE category_id = ?', categoryId).changes;
    space.audit(actor, 'budget.deleted', 'budget', categoryId, { rows: Number(n) });
    return { deleted: Number(n) };
  });
}

/** Post-commit hook: emit a budget alert when an expense crosses 80% or 100% of its budget. */
export function budgetAlertHook(space: Space, result: PostResult): void {
  const entry = result.entry;
  const month = monthOf(entry.date);
  for (const line of entry.lines) {
    if (line.accountType !== 'expense' || line.amount <= 0) continue;
    const st = budgetStatus(space, month).find((b) => b.categoryId === line.accountId);
    if (!st || st.available <= 0) continue;
    const before = st.spent - line.amount;
    const crossedOver = before <= st.available && st.spent > st.available;
    const crossedWarn = before * 10 < st.available * 8 && st.spent * 10 >= st.available * 8 && !crossedOver;
    if (crossedOver || crossedWarn) {
      space.emit('budget.alert', entry.id, {
        level: crossedOver ? 'over' : 'warning',
        categoryId: st.categoryId,
        categoryName: st.categoryName,
        amount: st.spent,
        currency: st.currency,
        ratioBp: st.ratioBp ?? undefined,
        description: `${st.categoryName} is at ${Math.round((st.ratioBp ?? 0) / 100)}% of its ${month} budget`,
      });
    }
  }
}

// ============================================================================ goals

export type GoalStage = 'seed' | 'sprout' | 'young' | 'mature' | 'complete';

export function goalStage(allocated: number, target: number): GoalStage {
  if (allocated >= target) return 'complete';
  const r = allocated / target;
  if (r < 0.1) return 'seed';
  if (r < 0.35) return 'sprout';
  if (r < 0.7) return 'young';
  return 'mature';
}

export const GOAL_THEMES = ['auto', 'shield', 'travel', 'tech', 'home', 'bloom'] as const;
export type GoalTheme = (typeof GOAL_THEMES)[number];

/** Visual theme for the Savings Garden plot. 'auto' infers one from the goal name. */
export function resolveGoalTheme(theme: string, name: string): Exclude<GoalTheme, 'auto'> {
  if (theme !== 'auto' && (GOAL_THEMES as readonly string[]).includes(theme)) return theme as Exclude<GoalTheme, 'auto'>;
  const n = name.toLowerCase();
  if (/emergenc|rainy|safety|buffer|cushion/.test(n)) return 'shield';
  if (/trip|travel|holiday|vacation|flight|kyoto|tour|visit/.test(n)) return 'travel';
  if (/laptop|phone|computer|camera|tech|gadget|console|pc\b/.test(n)) return 'tech';
  if (/home|house|flat|apartment|down ?payment|rent deposit/.test(n)) return 'home';
  return 'bloom';
}

export interface Goal {
  id: string;
  theme: GoalTheme;
  visual: Exclude<GoalTheme, 'auto'>;
  name: string;
  target: number;
  currency: string;
  deadline: string | null;
  accountId: string | null;
  accountName: string | null;
  allocated: number;
  remaining: number;
  progressBp: number;
  stage: GoalStage;
  monthlyNeeded: number | null;
  monthsLeft: number | null;
  archived: boolean;
  createdAt: string;
  movements: { id: string; date: string; amount: number; note: string | null; createdAt: string }[];
  /** Set when the earmarked account no longer covers all goals' reservations against it. */
  overEarmarked: { accountBalance: number; earmarkedTotal: number; shortfall: number } | null;
}

export function createGoal(
  space: Space,
  input: { name: string; target: number; deadline?: string | null; accountId?: string | null; currency?: string; theme?: GoalTheme },
  actor: Actor = 'user',
) {
  const name = input.name.trim();
  if (!name || name.length > 80) throw new LedgerError('invalid_name', 'Goal name must be 1–80 characters');
  assertMinor(input.target);
  assertWithinCeiling(input.target, 'Goal target');
  if (input.target <= 0) throw new LedgerError('invalid_amount', 'Target must be greater than zero');
  if (input.deadline && !isValidDate(input.deadline)) throw new LedgerError('invalid_date', 'Invalid deadline');
  let currency = input.currency ?? space.baseCurrency;
  if (input.accountId) {
    const a = space.account(input.accountId);
    if (!a || a.type !== 'asset') throw new LedgerError('invalid_account', 'Goals can only earmark asset accounts');
    currency = a.currency;
  }
  const id = newId('goal');
  tx(space.db, () => {
    run(
      space.db,
      'INSERT INTO goals (id, name, target_minor, currency, deadline, account_id, created_at, theme) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      name,
      input.target,
      currency,
      input.deadline ?? null,
      input.accountId ?? null,
      nowIso(),
      input.theme && (GOAL_THEMES as readonly string[]).includes(input.theme) ? input.theme : 'auto',
    );
    space.audit(actor, 'goal.created', 'goal', id, { name, target: input.target, currency, deadline: input.deadline ?? null, accountId: input.accountId ?? null });
  });
  return getGoal(space, id)!;
}

export function updateGoal(space: Space, id: string, patch: { name?: string; target?: number; deadline?: string | null; archived?: boolean; theme?: GoalTheme }, actor: Actor = 'user') {
  const g = getGoal(space, id);
  if (!g) throw new LedgerError('not_found', 'Goal not found');
  return tx(space.db, () => {
    if (patch.name !== undefined) {
      const n = patch.name.trim();
      if (!n || n.length > 80) throw new LedgerError('invalid_name', 'Goal name must be 1–80 characters');
      run(space.db, 'UPDATE goals SET name = ? WHERE id = ?', n, id);
    }
    if (patch.target !== undefined) {
      assertMinor(patch.target);
      assertWithinCeiling(patch.target, 'Goal target');
      if (patch.target <= 0) throw new LedgerError('invalid_amount', 'Target must be greater than zero');
      run(space.db, 'UPDATE goals SET target_minor = ? WHERE id = ?', patch.target, id);
    }
    if (patch.deadline !== undefined) {
      if (patch.deadline && !isValidDate(patch.deadline)) throw new LedgerError('invalid_date', 'Invalid deadline');
      run(space.db, 'UPDATE goals SET deadline = ? WHERE id = ?', patch.deadline, id);
    }
    if (patch.archived !== undefined) run(space.db, 'UPDATE goals SET archived = ? WHERE id = ?', patch.archived ? 1 : 0, id);
    if (patch.theme !== undefined) {
      if (!(GOAL_THEMES as readonly string[]).includes(patch.theme)) throw new LedgerError('invalid_theme', 'Unknown garden theme');
      run(space.db, 'UPDATE goals SET theme = ? WHERE id = ?', patch.theme, id);
    }
    space.audit(actor, 'goal.updated', 'goal', id, { patch, before: { name: g.name, target: g.target, deadline: g.deadline } });
    return getGoal(space, id)!;
  });
}

function earmarkedAgainst(space: Space, accountId: string): number {
  return (
    get<{ s: number | null }>(
      space.db,
      'SELECT SUM(m.amount_minor) s FROM goal_movements m JOIN goals g ON g.id = m.goal_id WHERE g.account_id = ?',
      accountId,
    )?.s ?? 0
  );
}

export function unearmarked(space: Space, accountId: string): number {
  return (space.balances().get(accountId) ?? 0) - earmarkedAgainst(space, accountId);
}

export interface EarmarkHealth {
  accountId: string;
  accountName: string;
  currency: string;
  balance: number;
  earmarked: number;
  free: number;
  /** earmarked − balance when positive: later spending/reversals left goals reserving money that is no longer there. */
  shortfall: number;
}

/**
 * Pure read-only check: for every account that goals earmark against, compare total earmarks
 * (including archived goals, whose reservations persist until released) with today's balance.
 * Allocations are never modified automatically — the UI warns and the user decides.
 */
export function earmarkHealth(space: Space): EarmarkHealth[] {
  const rows = all<{ account_id: string; name: string; currency: string; e: number }>(
    space.db,
    `SELECT g.account_id, a.name, a.currency, SUM(m.amount_minor) e
       FROM goal_movements m JOIN goals g ON g.id = m.goal_id JOIN accounts a ON a.id = g.account_id
      WHERE g.account_id IS NOT NULL GROUP BY g.account_id`,
  );
  const bal = space.balances();
  return rows.map((r) => {
    const balance = bal.get(r.account_id) ?? 0;
    return { accountId: r.account_id, accountName: r.name, currency: r.currency, balance, earmarked: r.e, free: balance - r.e, shortfall: Math.max(r.e - balance, 0) };
  });
}

export function moveGoal(
  space: Space,
  goalId: string,
  input: { amount: number; date: string; note?: string | null; idempotencyKey?: string | null },
  actor: Actor = 'user',
) {
  assertMinor(input.amount);
  assertWithinCeiling(input.amount, 'Goal movement');
  if (input.amount === 0) throw new LedgerError('invalid_amount', 'Amount cannot be zero');
  if (!isValidDate(input.date)) throw new LedgerError('invalid_date', 'Invalid date');
  const out = tx(space.db, () =>
    space.idempotent('goal.move', input.idempotencyKey, { goalId, ...input }, () => {
      const g = getGoal(space, goalId);
      if (!g) throw new LedgerError('not_found', 'Goal not found');
      if (g.archived) throw new LedgerError('archived', 'Goal is archived');
      if (input.amount < 0 && -input.amount > g.allocated) {
        throw new LedgerError('insufficient_allocation', 'Cannot withdraw more than is allocated to this goal');
      }
      if (input.amount > 0 && g.accountId) {
        const free = unearmarked(space, g.accountId);
        if (input.amount > free) {
          throw new LedgerError(
            'insufficient_funds',
            `Only ${free} minor units of ${g.accountName} are not already earmarked; earmarks cannot exceed the account balance`,
          );
        }
      }
      const id = newId('gm');
      run(
        space.db,
        'INSERT INTO goal_movements (id, goal_id, date, amount_minor, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        goalId,
        input.date,
        input.amount,
        input.note ?? null,
        nowIso(),
      );
      const after = g.allocated + input.amount;
      const completed = g.allocated < g.target && after >= g.target;
      const ev = space.emit(completed ? 'goal.completed' : input.amount > 0 ? 'goal.contributed' : 'goal.withdrawn', null, {
        goalId,
        goalName: g.name,
        amount: Math.abs(input.amount),
        currency: g.currency,
        date: input.date,
        description: input.note || (input.amount > 0 ? `Earmarked for ${g.name}` : `Released from ${g.name}`),
        stageFrom: goalStage(g.allocated, g.target),
        stageTo: goalStage(after, g.target),
        progressBp: Math.min(Math.floor((after * 10_000) / g.target), 10_000),
      });
      space.audit(actor, input.amount > 0 ? 'goal.contributed' : 'goal.withdrawn', 'goal', goalId, { movementId: id, amount: input.amount, eventId: ev.id });
      return { movementId: id, eventId: ev.id };
    }),
  );
  return { goal: getGoal(space, goalId)!, event: space.getEvent(out.result.eventId)!, replayed: out.replayed };
}

export function getGoal(space: Space, id: string): Goal | null {
  return listGoals(space, true).find((g) => g.id === id) ?? null;
}

export function listGoals(space: Space, includeArchived = false, today = todayIn()): Goal[] {
  const rows = all<{
    id: string;
    name: string;
    target_minor: number;
    currency: string;
    deadline: string | null;
    account_id: string | null;
    account_name: string | null;
    archived: number;
    theme: string;
    created_at: string;
  }>(
    space.db,
    `SELECT g.*, a.name account_name FROM goals g LEFT JOIN accounts a ON a.id = g.account_id
     ${includeArchived ? '' : 'WHERE g.archived = 0'} ORDER BY g.created_at`,
  );
  const moves = all<{ id: string; goal_id: string; date: string; amount_minor: number; note: string | null; created_at: string }>(
    space.db,
    'SELECT * FROM goal_movements ORDER BY date, created_at',
  );
  const health = new Map(earmarkHealth(space).map((h) => [h.accountId, h]));
  return rows.map((r) => {
    const mv = moves.filter((m) => m.goal_id === r.id);
    const h = r.account_id ? health.get(r.account_id) : undefined;
    const allocated = mv.reduce((s, m) => s + m.amount_minor, 0);
    const remaining = Math.max(r.target_minor - allocated, 0);
    let monthsLeft: number | null = null;
    let monthlyNeeded: number | null = null;
    if (r.deadline) {
      monthsLeft = Math.max(monthsBetween(monthOf(today), monthOf(r.deadline)), 0);
      monthlyNeeded = remaining === 0 ? 0 : monthsLeft > 0 ? Math.ceil(remaining / monthsLeft) : remaining;
    }
    return {
      id: r.id,
      theme: (r.theme ?? 'auto') as GoalTheme,
      visual: resolveGoalTheme(r.theme ?? 'auto', r.name),
      name: r.name,
      target: r.target_minor,
      currency: r.currency,
      deadline: r.deadline,
      accountId: r.account_id,
      accountName: r.account_name,
      allocated,
      remaining,
      progressBp: Math.min(Math.floor((allocated * 10_000) / r.target_minor), 10_000),
      stage: goalStage(allocated, r.target_minor),
      monthlyNeeded,
      monthsLeft,
      archived: !!r.archived,
      createdAt: r.created_at,
      movements: mv.map((m) => ({ id: m.id, date: m.date, amount: m.amount_minor, note: m.note, createdAt: m.created_at })),
      overEarmarked: h && h.shortfall > 0 ? { accountBalance: h.balance, earmarkedTotal: h.earmarked, shortfall: h.shortfall } : null,
    };
  });
}

// ============================================================================ recurring

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface RecurringInput {
  name: string;
  opType: 'income' | 'expense' | 'transfer';
  amount: number;
  /** income: receiving account; expense: paying account; transfer: source account */
  accountId: string;
  /** income: income category; expense: expense category; transfer: destination account */
  counterId: string;
  frequency: Frequency;
  interval?: number;
  anchorDate: string;
  endDate?: string | null;
  timezone?: string;
  autoPost?: boolean;
}

interface RecurringRow {
  id: string;
  name: string;
  op_type: 'income' | 'expense' | 'transfer';
  amount_minor: number;
  currency: string;
  account_id: string;
  counter_id: string;
  frequency: Frequency;
  interval_n: number;
  anchor_date: string;
  end_date: string | null;
  timezone: string;
  next_due: string | null;
  auto_post: number;
  active: number;
  created_at: string;
  updated_at: string;
}

/** The n-th occurrence (n ≥ 0) of a schedule. Monthly/yearly schedules keep the anchor's day, clamped to month length. */
export function occurrence(anchor: string, frequency: Frequency, interval: number, n: number): string {
  switch (frequency) {
    case 'daily':
      return addDays(anchor, n * interval);
    case 'weekly':
      return addDays(anchor, n * interval * 7);
    case 'monthly':
      return addMonths(anchor, n * interval, parseDate(anchor).d);
    case 'yearly':
      return addMonths(anchor, n * interval * 12, parseDate(anchor).d);
  }
}

/** First occurrence strictly after `after` (or the anchor itself when `after` is null). */
export function nextOccurrence(anchor: string, frequency: Frequency, interval: number, after: string | null): string {
  if (!after || after < anchor) return anchor;
  // jump close to the target, then step
  const approxDays = daysBetween(anchor, after);
  const unit = frequency === 'daily' ? 1 : frequency === 'weekly' ? 7 : frequency === 'monthly' ? 28 : 365;
  let n = Math.max(Math.floor(approxDays / (unit * interval)) - 2, 0);
  for (;;) {
    const d = occurrence(anchor, frequency, interval, n);
    if (d > after) return d;
    n++;
  }
}

function recurringToOp(r: RecurringRow, date: string): Operation {
  const base = { date, description: r.name, amount: r.amount_minor };
  if (r.op_type === 'transfer') return { ...base, type: 'transfer', fromAccountId: r.account_id, toAccountId: r.counter_id };
  return { ...base, type: r.op_type, accountId: r.account_id, categoryId: r.counter_id };
}

export function createRecurring(space: Space, input: RecurringInput, actor: Actor = 'user') {
  const name = input.name.trim();
  if (!name || name.length > 120) throw new LedgerError('invalid_name', 'Name must be 1–120 characters');
  const interval = input.interval ?? 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > 366) throw new LedgerError('invalid_interval', 'Interval must be 1–366');
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(input.frequency)) throw new LedgerError('invalid_frequency', 'Invalid frequency');
  if (!isValidDate(input.anchorDate)) throw new LedgerError('invalid_date', 'Invalid start date');
  if (input.endDate && (!isValidDate(input.endDate) || input.endDate < input.anchorDate)) throw new LedgerError('invalid_date', 'Invalid end date');
  const timezone = input.timezone ?? 'UTC';
  if (!isValidTimeZone(timezone)) throw new LedgerError('invalid_timezone', 'Unknown time zone');
  const fake = { op_type: input.opType, amount_minor: input.amount, account_id: input.accountId, counter_id: input.counterId, name } as RecurringRow;
  // validate accounts/types through the same domain rules used at posting time
  const draft = operationToDraft(recurringToOp(fake, input.anchorDate), space.accountMap());
  const id = newId('rec');
  const now = nowIso();
  tx(space.db, () => {
    run(
      space.db,
      `INSERT INTO recurring (id, name, op_type, amount_minor, currency, account_id, counter_id, frequency, interval_n, anchor_date,
         end_date, timezone, next_due, auto_post, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      id,
      name,
      input.opType,
      input.amount,
      draft.currency,
      input.accountId,
      input.counterId,
      input.frequency,
      interval,
      input.anchorDate,
      input.endDate ?? null,
      timezone,
      input.anchorDate,
      input.autoPost ? 1 : 0,
      now,
      now,
    );
    space.audit(actor, 'recurring.created', 'recurring', id, { ...input, interval });
  });
  return getRecurring(space, id)!;
}

export function updateRecurring(space: Space, id: string, patch: { active?: boolean; autoPost?: boolean; amount?: number; name?: string }, actor: Actor = 'user') {
  const r = getRecurring(space, id);
  if (!r) throw new LedgerError('not_found', 'Recurring item not found');
  return tx(space.db, () => {
    if (patch.active !== undefined) run(space.db, 'UPDATE recurring SET active = ? WHERE id = ?', patch.active ? 1 : 0, id);
    if (patch.autoPost !== undefined) run(space.db, 'UPDATE recurring SET auto_post = ? WHERE id = ?', patch.autoPost ? 1 : 0, id);
    if (patch.amount !== undefined) {
      assertMinor(patch.amount);
      if (patch.amount <= 0) throw new LedgerError('invalid_amount', 'Amount must be greater than zero');
      run(space.db, 'UPDATE recurring SET amount_minor = ? WHERE id = ?', patch.amount, id);
    }
    if (patch.name !== undefined) {
      const n = patch.name.trim();
      if (!n || n.length > 120) throw new LedgerError('invalid_name', 'Name must be 1–120 characters');
      run(space.db, 'UPDATE recurring SET name = ? WHERE id = ?', n, id);
    }
    run(space.db, 'UPDATE recurring SET updated_at = ? WHERE id = ?', nowIso(), id);
    space.audit(actor, 'recurring.updated', 'recurring', id, { patch });
    return getRecurring(space, id)!;
  });
}

export interface RecurringItem {
  id: string;
  name: string;
  opType: 'income' | 'expense' | 'transfer';
  amount: number;
  currency: string;
  accountId: string;
  counterId: string;
  accountName: string;
  counterName: string;
  frequency: Frequency;
  interval: number;
  anchorDate: string;
  endDate: string | null;
  timezone: string;
  nextDue: string | null;
  autoPost: boolean;
  active: boolean;
  district: District;
  lastRun: { dueDate: string; status: string; entryId: string | null } | null;
}

function computeNextDue(space: Space, r: RecurringRow): string | null {
  const last = get<{ d: string | null }>(space.db, 'SELECT MAX(due_date) d FROM recurring_runs WHERE recurring_id = ?', r.id)?.d ?? null;
  const next = nextOccurrence(r.anchor_date, r.frequency, r.interval_n, last);
  if (r.end_date && next > r.end_date) return null;
  return next;
}

export function listRecurring(space: Space): RecurringItem[] {
  const rows = all<RecurringRow & { an: string; cn: string; ct: string }>(
    space.db,
    `SELECT r.*, a.name an, c.name cn, c.type ct FROM recurring r JOIN accounts a ON a.id = r.account_id JOIN accounts c ON c.id = r.counter_id
     ORDER BY r.active DESC, r.next_due`,
  );
  return rows.map((r) => {
    const last = get<{ due_date: string; status: string; entry_id: string | null }>(
      space.db,
      'SELECT due_date, status, entry_id FROM recurring_runs WHERE recurring_id = ? ORDER BY due_date DESC LIMIT 1',
      r.id,
    );
    return {
      id: r.id,
      name: r.name,
      opType: r.op_type,
      amount: r.amount_minor,
      currency: r.currency,
      accountId: r.account_id,
      counterId: r.counter_id,
      accountName: r.an,
      counterName: r.cn,
      frequency: r.frequency,
      interval: r.interval_n,
      anchorDate: r.anchor_date,
      endDate: r.end_date,
      timezone: r.timezone,
      nextDue: r.next_due,
      autoPost: !!r.auto_post,
      active: !!r.active,
      district: r.op_type === 'income' ? 'income' : r.op_type === 'expense' ? 'expenses' : r.ct === 'liability' ? 'debt' : 'treasury',
      lastRun: last ? { dueDate: last.due_date, status: last.status, entryId: last.entry_id } : null,
    };
  });
}

export function getRecurring(space: Space, id: string) {
  return listRecurring(space).find((r) => r.id === id) ?? null;
}

/** Occurrences due on or before `today` in each template's own time zone (or an explicit date). */
export function dueOccurrences(space: Space, today?: string, horizonDays = 0) {
  const rows = all<RecurringRow>(space.db, 'SELECT * FROM recurring WHERE active = 1');
  const out: { recurringId: string; name: string; dueDate: string; amount: number; currency: string; opType: string; autoPost: boolean; overdue: boolean }[] = [];
  for (const r of rows) {
    const localToday = today ?? todayIn(r.timezone);
    const limit = addDays(localToday, horizonDays);
    let next = computeNextDue(space, r);
    let guard = 0;
    while (next && next <= limit && guard++ < 400) {
      out.push({
        recurringId: r.id,
        name: r.name,
        dueDate: next,
        amount: r.amount_minor,
        currency: r.currency,
        opType: r.op_type,
        autoPost: !!r.auto_post,
        overdue: next < localToday,
      });
      next = nextOccurrence(r.anchor_date, r.frequency, r.interval_n, next);
      if (r.end_date && next > r.end_date) next = null;
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

/**
 * Post (or skip) one occurrence. Idempotent per (template, due date): the same occurrence
 * can never be posted twice, no matter how often the request is retried.
 */
export function settleOccurrence(space: Space, recurringId: string, dueDate: string, action: 'post' | 'skip', actor: Actor = 'user') {
  const r = get<RecurringRow>(space.db, 'SELECT * FROM recurring WHERE id = ?', recurringId);
  if (!r) throw new LedgerError('not_found', 'Recurring item not found');
  if (!isValidDate(dueDate)) throw new LedgerError('invalid_date', 'Invalid due date');
  // must be a genuine occurrence of the schedule
  const isOcc = nextOccurrence(r.anchor_date, r.frequency, r.interval_n, addDays(dueDate, -1)) === dueDate;
  if (!isOcc) throw new LedgerError('not_an_occurrence', `${dueDate} is not a scheduled date for this item`);
  return tx(space.db, () => {
    const existing = get<{ status: string; entry_id: string | null }>(
      space.db,
      'SELECT status, entry_id FROM recurring_runs WHERE recurring_id = ? AND due_date = ?',
      recurringId,
      dueDate,
    );
    if (existing) return { status: existing.status, entryId: existing.entry_id, replayed: true, result: null as PostResult | null };
    let result: PostResult | null = null;
    if (action === 'post') {
      result = space.postOperation(recurringToOp(r, dueDate), {
        source: 'recurring',
        actor,
        idempotencyKey: `recurring:${recurringId}:${dueDate}`,
        recurringId,
        eventType: 'recurring.posted',
      });
    }
    run(
      space.db,
      'INSERT INTO recurring_runs (recurring_id, due_date, status, entry_id, at) VALUES (?, ?, ?, ?, ?)',
      recurringId,
      dueDate,
      action === 'post' ? 'posted' : 'skipped',
      result?.entry.id ?? null,
      nowIso(),
    );
    run(space.db, 'UPDATE recurring SET next_due = ?, updated_at = ? WHERE id = ?', computeNextDue(space, r), nowIso(), recurringId);
    space.audit(actor, action === 'post' ? 'recurring.posted' : 'recurring.skipped', 'recurring', recurringId, { dueDate, entryId: result?.entry.id ?? null });
    return { status: action === 'post' ? 'posted' : 'skipped', entryId: result?.entry.id ?? null, replayed: false, result };
  });
}

/** Auto-post due occurrences only for templates the user explicitly opted into auto-posting. */
export function runAutoPost(space: Space, today?: string) {
  const due = dueOccurrences(space, today).filter((d) => d.autoPost);
  const posted: string[] = [];
  for (const d of due) {
    try {
      const r = settleOccurrence(space, d.recurringId, d.dueDate, 'post', 'recurring');
      if (!r.replayed && r.entryId) posted.push(r.entryId);
    } catch (e) {
      space.audit('recurring', 'recurring.autopost_failed', 'recurring', d.recurringId, { dueDate: d.dueDate, error: (e as Error).message });
    }
  }
  return posted;
}

/** Monthly committed amount of active recurring items (for forecasting). */
export function recurringMonthlyCommitments(space: Space) {
  return listRecurring(space)
    .filter((r) => r.active)
    .map((r) => {
      const perYear = r.frequency === 'daily' ? 365 / r.interval : r.frequency === 'weekly' ? 52 / r.interval : r.frequency === 'monthly' ? 12 / r.interval : 1 / r.interval;
      return { ...r, monthlyEquivalent: Math.round((r.amount * perYear) / 12) };
    });
}

export { monthStart, monthEnd };
