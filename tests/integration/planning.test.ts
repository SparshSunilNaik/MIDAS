import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  budgetStatus,
  createGoal,
  createRecurring,
  dueOccurrences,
  listGoals,
  moveGoal,
  nextOccurrence,
  occurrence,
  runAutoPost,
  setBudget,
  settleOccurrence,
} from '../../src/db/planning.ts';
import { monthlyFlows, netWorthSeries, snapshot } from '../../src/db/analytics.ts';
import type { Space } from '../../src/db/space.ts';
import { basicChart, tempSpace } from '../helpers/space.ts';

let t: ReturnType<typeof tempSpace>;
let space: Space;
let c: ReturnType<typeof basicChart>;
beforeEach(() => {
  t = tempSpace();
  space = t.space;
  c = basicChart(space);
});
afterEach(() => t.cleanup());

const exp = (date: string, amount: number, cat = c.food.id, acct = c.bank.id) =>
  space.postOperation({ type: 'expense', date, description: 'x', amount, accountId: acct, categoryId: cat });

describe('cash flow', () => {
  it('excludes transfers and nets reversals', () => {
    space.postOperation({ type: 'income', date: '2026-03-01', description: 'Pay', amount: 100_000, accountId: c.bank.id, categoryId: c.salary.id });
    exp('2026-03-05', 30_000);
    const wrong = exp('2026-03-06', 5_000);
    space.reverse(wrong.entry.id, { date: '2026-03-07' });
    space.postOperation({ type: 'transfer', date: '2026-03-08', description: 'ATM', amount: 20_000, fromAccountId: c.bank.id, toAccountId: c.wallet.id });
    space.postOperation({ type: 'transfer', date: '2026-03-09', description: 'Card bill', amount: 1_000, fromAccountId: c.bank.id, toAccountId: c.card.id });
    const [m] = monthlyFlows(space, '2026-03', '2026-03');
    expect(m).toEqual({ month: '2026-03', income: 100_000, expense: 30_000, net: 70_000 });
  });

  it('computes snapshot and net worth series', () => {
    space.postOperation({ type: 'opening', date: '2026-01-01', description: 'Open', amount: 50_000, accountId: c.bank.id, equityId: c.equity.id });
    space.postOperation({ type: 'opening', date: '2026-01-01', description: 'Loan', amount: 20_000, accountId: c.loan.id, equityId: c.equity.id });
    exp('2026-02-10', 10_000, c.food.id, c.card.id);
    const s = snapshot(space, '2026-02-28');
    expect(s).toMatchObject({ liquid: 50_000, liabilities: 30_000, netWorth: 20_000, monthExpense: 10_000, monthIncome: 0 });
    expect(netWorthSeries(space, '2026-01', '2026-03').map((r) => r.netWorth)).toEqual([30_000, 20_000, 20_000]);
  });
});

describe('budgets', () => {
  it('computes status with warning and over thresholds', () => {
    setBudget(space, { categoryId: c.food.id, month: '2026-03', amount: 10_000 });
    exp('2026-03-02', 7_000);
    expect(budgetStatus(space, '2026-03')[0]).toMatchObject({ spent: 7_000, available: 10_000, remaining: 3_000, status: 'ok', ratioBp: 7000 });
    exp('2026-03-03', 1_000);
    expect(budgetStatus(space, '2026-03')[0]!.status).toBe('warning');
    exp('2026-03-04', 2_001);
    expect(budgetStatus(space, '2026-03')[0]).toMatchObject({ status: 'over', remaining: -1 });
    const alerts = space.events().filter((e) => e.type === 'budget.alert');
    expect(alerts.map((a) => a.payload.level)).toEqual(['warning', 'over']);
  });

  it('carries rollover forward (including overspend) and applies new amounts from their start month', () => {
    setBudget(space, { categoryId: c.food.id, month: '2026-01', amount: 10_000, rollover: true });
    exp('2026-01-15', 4_000); // carry +6,000
    exp('2026-02-15', 18_000); // available 16,000 → carry −2,000
    setBudget(space, { categoryId: c.food.id, month: '2026-03', amount: 12_000, rollover: true });
    const mar = budgetStatus(space, '2026-03')[0]!;
    expect(mar).toMatchObject({ base: 12_000, carry: -2_000, available: 10_000, spent: 0 });
    expect(budgetStatus(space, '2026-02')[0]).toMatchObject({ base: 10_000, carry: 6_000, available: 16_000, spent: 18_000, status: 'over' });
  });

  it('transfers never count against budgets', () => {
    setBudget(space, { categoryId: c.food.id, month: '2026-03', amount: 1_000 });
    space.postOperation({ type: 'transfer', date: '2026-03-08', description: 'ATM', amount: 20_000, fromAccountId: c.bank.id, toAccountId: c.wallet.id });
    expect(budgetStatus(space, '2026-03')[0]!.spent).toBe(0);
  });
});

describe('goals (earmarks)', () => {
  it('earmarks cannot exceed the account balance and do not change net worth', () => {
    space.postOperation({ type: 'opening', date: '2026-01-01', description: 'Open', amount: 100_000, accountId: c.bank.id, equityId: c.equity.id });
    const g1 = createGoal(space, { name: 'Trip', target: 80_000, accountId: c.bank.id, deadline: '2026-12-31' });
    const g2 = createGoal(space, { name: 'Laptop', target: 60_000, accountId: c.bank.id });
    const nwBefore = snapshot(space, '2026-01-31').netWorth;
    moveGoal(space, g1.id, { amount: 70_000, date: '2026-01-10' });
    expect(() => moveGoal(space, g2.id, { amount: 30_001, date: '2026-01-10' })).toThrow(/earmark/);
    moveGoal(space, g2.id, { amount: 30_000, date: '2026-01-10' });
    expect(snapshot(space, '2026-01-31').netWorth).toBe(nwBefore);
    expect(() => moveGoal(space, g1.id, { amount: -70_001, date: '2026-01-11' })).toThrow(/withdraw/);
    expect(() => moveGoal(space, g1.id, { amount: 10_000, date: '2026-01-12' })).toThrow(/earmark/);
    expect(moveGoal(space, g2.id, { amount: -10_000, date: '2026-01-12' }).event.type).toBe('goal.withdrawn');
    const r = moveGoal(space, g1.id, { amount: 10_000, date: '2026-01-12' });
    expect(r.event.type).toBe('goal.completed');
    const goals = listGoals(space, false, '2026-02-01');
    expect(goals[0]).toMatchObject({ allocated: 80_000, stage: 'complete', progressBp: 10_000 });
    expect(goals[1]).toMatchObject({ allocated: 20_000, stage: 'sprout', progressBp: 3_333 });
  });

  it('goal contributions are idempotent', () => {
    space.postOperation({ type: 'opening', date: '2026-01-01', description: 'Open', amount: 100_000, accountId: c.bank.id, equityId: c.equity.id });
    const g = createGoal(space, { name: 'Trip', target: 80_000, accountId: c.bank.id });
    moveGoal(space, g.id, { amount: 5_000, date: '2026-01-10', idempotencyKey: 'gk' });
    moveGoal(space, g.id, { amount: 5_000, date: '2026-01-10', idempotencyKey: 'gk' });
    expect(listGoals(space)[0]!.allocated).toBe(5_000);
  });

  it('computes monthly contribution needed', () => {
    const g = createGoal(space, { name: 'Fund', target: 120_000, deadline: '2026-12-15' });
    expect(listGoals(space, false, '2026-06-20').find((x) => x.id === g.id)).toMatchObject({ monthsLeft: 6, monthlyNeeded: 20_000 });
  });
});

describe('recurring schedules', () => {
  it('generates month-end-clamped occurrences', () => {
    expect(occurrence('2026-01-31', 'monthly', 1, 1)).toBe('2026-02-28');
    expect(occurrence('2026-01-31', 'monthly', 1, 2)).toBe('2026-03-31');
    expect(occurrence('2024-02-29', 'yearly', 1, 1)).toBe('2025-02-28');
    expect(nextOccurrence('2026-01-05', 'weekly', 2, '2026-01-05')).toBe('2026-01-19');
    expect(nextOccurrence('2026-01-31', 'monthly', 1, '2026-02-28')).toBe('2026-03-31');
  });

  it('separates scheduled from posted and posts each occurrence at most once', () => {
    const r = createRecurring(space, {
      name: 'Rent',
      opType: 'expense',
      amount: 25_000,
      accountId: c.bank.id,
      counterId: c.rent.id,
      frequency: 'monthly',
      anchorDate: '2026-01-01',
      timezone: 'Asia/Kolkata',
    });
    expect(space.listEntries().total).toBe(0); // nothing posted by creating a schedule
    const due = dueOccurrences(space, '2026-03-15');
    expect(due.map((d) => d.dueDate)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01']);
    const a = settleOccurrence(space, r.id, '2026-01-01', 'post');
    const b = settleOccurrence(space, r.id, '2026-01-01', 'post');
    expect(b.replayed).toBe(true);
    expect(b.entryId).toBe(a.entryId);
    settleOccurrence(space, r.id, '2026-02-01', 'skip');
    expect(() => settleOccurrence(space, r.id, '2026-02-15', 'post')).toThrow(/not a scheduled date/);
    expect(dueOccurrences(space, '2026-03-15').map((d) => d.dueDate)).toEqual(['2026-03-01']);
    expect(space.listEntries().total).toBe(1);
    expect(space.entry(a.entryId!)!.source).toBe('recurring');
  });

  it('auto-posts only templates that opted in', () => {
    createRecurring(space, { name: 'Manual', opType: 'expense', amount: 1_000, accountId: c.bank.id, counterId: c.food.id, frequency: 'monthly', anchorDate: '2026-01-01' });
    createRecurring(space, { name: 'Auto', opType: 'income', amount: 9_000, accountId: c.bank.id, counterId: c.salary.id, frequency: 'monthly', anchorDate: '2026-01-01', autoPost: true });
    expect(runAutoPost(space, '2026-02-10')).toHaveLength(2);
    expect(runAutoPost(space, '2026-02-10')).toHaveLength(0);
    expect(space.balances().get(c.bank.id)).toBe(18_000);
  });
});
