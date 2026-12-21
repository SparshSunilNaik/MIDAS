import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProposal, decideProposal, listProposals } from '../../src/ai/proposals.ts';
import { runTool, type ToolContext, toolCatalog } from '../../src/ai/tools.ts';
import { setBudget } from '../../src/db/planning.ts';
import type { Space } from '../../src/db/space.ts';
import { basicChart, tempSpace } from '../helpers/space.ts';

let t: ReturnType<typeof tempSpace>;
let space: Space;
let c: ReturnType<typeof basicChart>;
let ctx: ToolContext;
beforeEach(() => {
  t = tempSpace();
  space = t.space;
  c = basicChart(space);
  ctx = { space, today: '2026-05-20', origin: 'test', actor: 'system' };
  // Hand-checked fixture: bank opens at ₹50,000; April salary ₹80,000; April food ₹6,000 + ₹4,000; rent ₹25,000;
  // May food ₹1,500 on the card; ATM transfer ₹2,000 (excluded from income/expense).
  space.postOperation({ type: 'opening', date: '2026-04-01', description: 'Open', amount: 5_000_000, accountId: c.bank.id, equityId: c.equity.id });
  space.postOperation({ type: 'income', date: '2026-04-01', description: 'Salary', amount: 8_000_000, accountId: c.bank.id, categoryId: c.salary.id });
  space.postOperation({ type: 'expense', date: '2026-04-05', description: 'Groceries', amount: 600_000, accountId: c.bank.id, categoryId: c.food.id });
  space.postOperation({ type: 'expense', date: '2026-04-15', description: 'Dinner', amount: 400_000, accountId: c.bank.id, categoryId: c.food.id });
  space.postOperation({ type: 'expense', date: '2026-04-03', description: 'Rent April', amount: 2_500_000, accountId: c.bank.id, categoryId: c.rent.id });
  space.postOperation({ type: 'expense', date: '2026-05-02', description: 'Snacks', amount: 150_000, accountId: c.card.id, categoryId: c.food.id });
  space.postOperation({ type: 'transfer', date: '2026-05-03', description: 'ATM', amount: 200_000, fromAccountId: c.bank.id, toAccountId: c.wallet.id });
});
afterEach(() => t.cleanup());

describe('deterministic tools (fixture data, exact expectations)', () => {
  it('catalogue marks only propose_* tools as writes', () => {
    const cat = toolCatalog();
    expect(cat.filter((x) => !x.readOnly).map((x) => x.name).sort()).toEqual(['propose_budget', 'propose_recategorization', 'propose_transaction']);
    expect(cat.length).toBe(17);
  });

  it('get_snapshot', () => {
    const s = runTool(ctx, 'get_snapshot') as Record<string, { minor: number; text: string }>;
    // bank 50,000 + 80,000 − 10,000 − 25,000 − 2,000 = 93,000; wallet 2,000 → liquid 95,000; card owes 1,500
    expect(s.liquid).toEqual({ minor: 9_500_000, text: '₹95,000.00' });
    expect(s.liabilities!.minor).toBe(150_000);
    expect(s.netWorth!.minor).toBe(9_350_000);
    expect(s.monthExpense!.minor).toBe(150_000);
  });

  it('cashflow excludes the transfer', () => {
    const r = runTool(ctx, 'cashflow', { fromMonth: '2026-04', toMonth: '2026-05' }) as { months: { month: string; income: { minor: number }; expense: { minor: number } }[] };
    expect(r.months.map((m) => [m.month, m.income.minor, m.expense.minor])).toEqual([
      ['2026-04', 8_000_000, 3_500_000],
      ['2026-05', 0, 150_000],
    ]);
    expect(() => runTool(ctx, 'cashflow', { fromMonth: '2020-01', toMonth: '2026-05' })).toThrow(/36 months/);
  });

  it('category_totals sorts and computes shares', () => {
    const r = runTool(ctx, 'category_totals', { from: '2026-04-01', to: '2026-04-30' }) as { total: { minor: number }; categories: { name: string; total: { minor: number }; sharePercent: number }[] };
    expect(r.total.minor).toBe(3_500_000);
    expect(r.categories.map((x) => [x.name, x.total.minor, x.sharePercent])).toEqual([
      ['Rent', 2_500_000, 71.4],
      ['Food', 1_000_000, 28.6],
    ]);
  });

  it('search_entries and get_entry are bounded and exact', () => {
    const r = runTool(ctx, 'search_entries', { query: 'Dinner' }) as { total: number; entries: { id: string }[] };
    expect(r.total).toBe(1);
    const e = runTool(ctx, 'get_entry', { entryId: r.entries[0]!.id }) as { lines: { account: string; side: string; amount: { minor: number } }[] };
    expect(e.lines).toEqual([
      expect.objectContaining({ account: 'Food', side: 'debit', amount: expect.objectContaining({ minor: 400_000 }) }),
      expect.objectContaining({ account: 'Bank', side: 'credit', amount: expect.objectContaining({ minor: 400_000 }) }),
    ]);
    expect(() => runTool(ctx, 'search_entries', { limit: 51 })).toThrow();
  });

  it('budgets_status mirrors the budget engine', () => {
    setBudget(space, { categoryId: c.food.id, month: '2026-05', amount: 180_000 });
    const r = runTool(ctx, 'budgets_status', { month: '2026-05' }) as { budgets: { category: string; spent: { minor: number }; usedPercent: number; status: string }[] };
    expect(r.budgets[0]).toMatchObject({ category: 'Food', spent: { minor: 150_000 }, usedPercent: 83.33, status: 'warning' });
  });

  it('run_scenario never writes to the ledger', () => {
    const before = space.listEntries({ limit: 1 }).total;
    const r = runTool(ctx, 'run_scenario', { spec: { name: 'Base', months: 6 } }) as { months: number; endLiquid: { minor: number } };
    expect(r.months).toBe(6);
    expect(typeof r.endLiquid.minor).toBe('number');
    expect(space.listEntries({ limit: 1 }).total).toBe(before);
  });
});

describe('proposals require approval and go through the ledger engine', () => {
  const op = () => ({ type: 'expense', date: '2026-05-10', description: 'Proposed lunch', amount: '320.00', accountId: c.bank.id, categoryId: c.food.id });

  it('propose_transaction creates a pending proposal only', () => {
    const before = space.listEntries({ limit: 1 }).total;
    const out = runTool(ctx, 'propose_transaction', { operation: op() }) as { proposalId: string; status: string };
    expect(out.status).toBe('pending');
    expect(space.listEntries({ limit: 1 }).total).toBe(before);
    expect(space.events().some((e) => e.type === 'ai.proposal')).toBe(true);
  });

  it('approval posts once via the normal engine; double decisions are refused', () => {
    const p = createProposal(space, { kind: 'post_entry', operation: op() }, { origin: 'test' });
    const bankBefore = space.balances().get(c.bank.id)!;
    const decided = decideProposal(space, p.id, 'approve');
    expect(decided.status).toBe('approved');
    const entry = space.entry(String(decided.result!.entryId))!;
    expect(entry).toMatchObject({ source: 'ai_proposal', proposalId: p.id, gross: 32_000 });
    expect(space.balances().get(c.bank.id)).toBe(bankBefore - 32_000);
    expect(() => decideProposal(space, p.id, 'approve')).toThrow(/already approved/);
    expect(() => decideProposal(space, p.id, 'reject')).toThrow(/already approved/);
    expect(space.auditLog({ entityId: p.id }).map((a) => a.action)).toContain('proposal.approved');
  });

  it('rejection changes nothing', () => {
    const p = createProposal(space, { kind: 'post_entry', operation: op() }, { origin: 'test' });
    const before = space.listEntries({ limit: 1 }).total;
    expect(decideProposal(space, p.id, 'reject').status).toBe('rejected');
    expect(space.listEntries({ limit: 1 }).total).toBe(before);
  });

  it('invalid proposals are refused at creation', () => {
    expect(() => createProposal(space, { kind: 'post_entry', operation: { ...op(), categoryId: c.salary.id } }, { origin: 'test' })).toThrow(/Expense category/);
    expect(() => createProposal(space, { kind: 'post_entry', operation: { ...op(), amount: '1.234' } }, { origin: 'test' })).toThrow(/decimal/);
    expect(() => createProposal(space, { kind: 'post_entry', operation: { type: 'opening', date: '2026-05-01', description: 'x', amount: '5', accountId: c.bank.id } }, { origin: 'test' })).toThrow(/opening/);
    expect(listProposals(space)).toHaveLength(0);
  });

  it('a proposal that is no longer valid at approval fails without partial writes', () => {
    const p = createProposal(space, { kind: 'post_entry', operation: op() }, { origin: 'test' });
    space.updateAccount(c.food.id, { archived: true });
    const before = space.listEntries({ limit: 1 }).total;
    const d = decideProposal(space, p.id, 'approve');
    expect(d.status).toBe('failed');
    expect(String(d.result!.error)).toMatch(/archived/);
    expect(space.listEntries({ limit: 1 }).total).toBe(before);
    expect(space.verifyIntegrity().ok).toBe(true);
  });

  it('re-categorisation = reversal + corrected entry, books stay balanced', () => {
    const dinner = space.listEntries({ search: 'Dinner' }).entries[0]!;
    const p = createProposal(space, { kind: 'recategorize', entryId: dinner.id, newCategoryId: c.rent.id, rationale: 'test' }, { origin: 'test' });
    const foodBefore = space.balances().get(c.food.id)!;
    const rentBefore = space.balances().get(c.rent.id)!;
    const d = decideProposal(space, p.id, 'approve');
    expect(d.status).toBe('approved');
    expect(space.entry(dinner.id)!.reversedById).toBe(d.result!.reversalId);
    const corrected = space.entry(String(d.result!.correctedEntryId))!;
    expect(corrected.lines.map((l) => [l.accountName, l.amount])).toEqual([
      ['Rent', 400_000],
      ['Bank', -400_000],
    ]);
    expect(space.balances().get(c.food.id)).toBe(foodBefore - 400_000);
    expect(space.balances().get(c.rent.id)).toBe(rentBefore + 400_000);
    expect(space.verifyIntegrity().ok).toBe(true);
    // cannot re-categorise to an income category or re-use a reversed entry
    expect(() => createProposal(space, { kind: 'recategorize', entryId: corrected.id, newCategoryId: c.salary.id }, { origin: 'test' })).toThrow(/expense category/);
    expect(() => createProposal(space, { kind: 'recategorize', entryId: dinner.id, newCategoryId: c.food.id }, { origin: 'test' })).toThrow(/already been reversed/);
  });

  it('budget proposals apply through setBudget', () => {
    const out = runTool(ctx, 'propose_budget', { categoryId: c.food.id, month: '2026-05', amount: '2500', rollover: false }) as { proposalId: string };
    const d = decideProposal(space, out.proposalId, 'approve');
    expect(d.result).toMatchObject({ categoryId: c.food.id, month: '2026-05', available: 250_000 });
    expect(() => runTool(ctx, 'propose_budget', { categoryId: c.salary.id, month: '2026-05', amount: '1' })).toThrow(/expense categories/);
  });
});
