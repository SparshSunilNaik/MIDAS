import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Space } from '../../src/db/index.ts';
import { createHolding, listHoldings, portfolioSummary, recordPrice, recordTrade, valuationHistory } from '../../src/db/portfolio.ts';
import {
  buildBaseline,
  compareScenariosFor,
  createScenario,
  deleteScenario,
  listScenarios,
  runScenario,
  scenarioCsv,
  updateScenario,
} from '../../src/db/scenarios.ts';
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

function seedHistory() {
  space.postOperation({ type: 'opening', date: '2026-01-01', description: 'Opening', amount: 10_000_000, accountId: c.bank.id, equityId: c.equity.id });
  for (const m of ['01', '02', '03']) {
    space.postOperation({ type: 'income', date: `2026-${m}-01`, description: 'Salary', amount: 6_000_000, accountId: c.bank.id, categoryId: c.salary.id });
    space.postOperation({ type: 'expense', date: `2026-${m}-03`, description: 'Rent', amount: 2_000_000, accountId: c.bank.id, categoryId: c.rent.id });
  }
  space.postOperation({ type: 'expense', date: '2026-01-10', description: 'Food', amount: 600_000, accountId: c.bank.id, categoryId: c.food.id });
  space.postOperation({ type: 'expense', date: '2026-02-10', description: 'Food', amount: 900_000, accountId: c.bank.id, categoryId: c.food.id });
  // a transfer must not affect the baseline
  space.postOperation({ type: 'transfer', date: '2026-02-11', description: 'ATM', amount: 100_000, fromAccountId: c.bank.id, toAccountId: c.wallet.id });
}

describe('scenario baseline', () => {
  it('averages trailing complete months from the ledger (hand-checked)', () => {
    seedHistory();
    const info = buildBaseline(space, { today: '2026-04-15', lookbackMonths: 3 });
    const b = info.baseline;
    expect(b.startMonth).toBe('2026-05');
    expect(b.baseIncome).toBe(6_000_000);
    expect(b.baseExpenseByCategory).toEqual([
      { id: c.rent.id, name: 'Rent', monthly: 2_000_000 },
      { id: c.food.id, name: 'Food', monthly: 500_000 }, // (6,000 + 9,000 + 0) / 3
    ]);
    // monthly expense totals 26,000 / 29,000 / 20,000 → σ = √(1.4e11) paise ≈ 3,74,165.74
    expect(b.historyExpenseStdDev).toBe(374_166);
    // liquid = 1,00,000 + 3 × 60,000 − 75,000 = 2,05,000 (transfer stays inside liquid)
    expect(b.startLiquid).toBe(20_500_000);
    expect(info.dataSufficient).toBe(true);
  });

  it('flags insufficient history instead of inventing a baseline', () => {
    const r = runScenario(space, { name: 'Empty', months: 3 }, { today: '2026-04-15' });
    expect(r.baseline.dataSufficient).toBe(false);
    expect(r.result.assumptions[0]).toMatch(/Insufficient history/);
    expect(r.result.summary.endLiquid).toBe(0);
  });
});

describe('running scenarios', () => {
  it('never touches the ledger and emits scenario.run', () => {
    seedHistory();
    const entriesBefore = space.listEntries().total;
    const balancesBefore = [...space.balances()];
    const eventsBefore = space.latestEventSeq();
    const r = runScenario(space, { name: 'Rent +15%', months: 12, expenseChanges: [{ categoryId: c.rent.id, changeBp: 1500 }] }, { today: '2026-04-15', lookbackMonths: 3 });
    // net = 60,000 − 23,000 − 5,000 = 32,000/mo ⇒ 2,05,000 + 12 × 32,000 = 5,89,000
    expect(r.result.summary.endLiquid).toBe(58_900_000);
    expect(space.listEntries().total).toBe(entriesBefore);
    expect([...space.balances()]).toEqual(balancesBefore);
    const evs = space.events(eventsBefore);
    expect(evs).toHaveLength(1);
    expect(evs[0]!.type).toBe('scenario.run');
    expect(evs[0]!.entryId).toBeNull();
  });

  it('compares scenarios with diffs vs the first', () => {
    seedHistory();
    const cmp = compareScenariosFor(
      space,
      [{ name: 'Base' }, { name: 'Rent +15%', expenseChanges: [{ categoryId: c.rent.id, changeBp: 1500 }] }],
      { today: '2026-04-15', lookbackMonths: 3 },
    );
    expect(cmp.diffs[1]!.endLiquidDiff).toBe(-12 * 300_000);
  });

  it('saves, updates, lists and deletes scenario specs with audit', () => {
    const s = createScenario(space, { name: 'Emergency fund', months: 6, emergencyFundMonths: 6 });
    expect(listScenarios(space)).toHaveLength(1);
    const u = updateScenario(space, s.id, { name: 'Emergency fund v2', months: 9 });
    expect(u.spec.months).toBe(9);
    expect(() => createScenario(space, { name: 'bad', months: 500 })).toThrow();
    deleteScenario(space, s.id);
    expect(listScenarios(space)).toHaveLength(0);
    expect(space.auditLog({ entityId: s.id }).map((a) => a.action)).toEqual(['scenario.deleted', 'scenario.updated', 'scenario.created']);
  });

  it('exports CSV with formula-injection protection', () => {
    seedHistory();
    const r = runScenario(space, { name: '=HYPERLINK("http://evil")', months: 2 }, { today: '2026-04-15', lookbackMonths: 3, emit: false });
    const csv = scenarioCsv(r.result);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toMatch(/\r\n2026-05,60000\.00,25000\.00,/);
    expect(csv).not.toMatch(/^=/m);
  });
});

describe('manual portfolio', () => {
  it('tracks average cost, realized and unrealized gains off-ledger', () => {
    const h = createHolding(space, { name: 'Nifty Index Fund', symbol: 'nifty-idx', assetClass: 'mutual_fund' });
    expect(h.symbol).toBe('NIFTY-IDX');
    recordTrade(space, h.id, { date: '2026-01-05', side: 'buy', quantity: '10', unitPrice: '100', fees: 2_000 });
    recordTrade(space, h.id, { date: '2026-02-05', side: 'buy', quantity: '5', unitPrice: '130' });
    recordTrade(space, h.id, { date: '2026-03-05', side: 'sell', quantity: '6', unitPrice: '150', fees: 1_500 });
    const unpriced = listHoldings(space, { asOf: '2026-03-31' })[0]!;
    expect(unpriced.status).toBe('unpriced');
    expect(unpriced.marketValue).toBeNull();
    recordPrice(space, h.id, { date: '2026-03-31', unitPrice: '140' });
    const v = listHoldings(space, { asOf: '2026-03-31' })[0]!;
    expect(v).toMatchObject({ quantity: '9', costBasis: 100_200, realized: 21_700, marketValue: 126_000, unrealized: 25_800, status: 'priced' });
    // 25,800 / 1,00,200 = 25.7485% → 2575 bp
    expect(v.unrealizedBp).toBe(2575);
    expect(v.lastPrice).toEqual({ price: '140', date: '2026-03-31', source: 'manual' });
    // off-ledger: no journal entries were created
    expect(space.listEntries().total).toBe(0);
  });

  it('rejects oversells atomically and never fabricates prices', () => {
    const h = createHolding(space, { name: 'Gold ETF', assetClass: 'etf' });
    recordTrade(space, h.id, { date: '2026-02-01', side: 'buy', quantity: '2', unitPrice: '5000' });
    expect(() => recordTrade(space, h.id, { date: '2026-02-02', side: 'sell', quantity: '3', unitPrice: '5000' })).toThrow(/Cannot sell/);
    expect(() => recordTrade(space, h.id, { date: '2026-01-01', side: 'sell', quantity: '1', unitPrice: '5000' })).toThrow(/Cannot sell/);
    expect(listHoldings(space)[0]!.trades).toHaveLength(1);
    expect(() => recordTrade(space, h.id, { date: '2026-02-02', side: 'buy', quantity: '0', unitPrice: '1' })).toThrow();
    expect(() => recordTrade(space, h.id, { date: '2026-02-02', side: 'buy', quantity: 'abc', unitPrice: '1' })).toThrow();
    expect(() => createHolding(space, { name: 'X', assetClass: 'tulips' })).toThrow();
    const s = portfolioSummary(space, '2026-02-28');
    expect(s.unpricedCount).toBe(1);
    expect(s.marketValue).toBe(0);
  });

  it('summarises allocation and month-end valuation history', () => {
    const eq = createHolding(space, { name: 'Equity Fund', assetClass: 'equity' });
    const gold = createHolding(space, { name: 'Gold', assetClass: 'gold' });
    recordTrade(space, eq.id, { date: '2026-01-15', side: 'buy', quantity: '30', unitPrice: '100' });
    recordTrade(space, gold.id, { date: '2026-01-15', side: 'buy', quantity: '1', unitPrice: '1000' });
    recordPrice(space, eq.id, { date: '2026-01-20', unitPrice: '100' });
    recordPrice(space, gold.id, { date: '2026-01-20', unitPrice: '1000' });
    recordPrice(space, eq.id, { date: '2026-03-05', unitPrice: '120' });
    const s = portfolioSummary(space, '2026-03-31');
    // equity 30 × 120 = 3,600; gold 1,000 ⇒ 4,600; allocation 78.26% / 21.74%
    expect(s.marketValue).toBe(460_000);
    expect(s.unrealized).toBe(60_000);
    expect(s.allocation).toEqual([
      { key: 'equity', value: 360_000, bp: 7826 },
      { key: 'gold', value: 100_000, bp: 2174 },
    ]);
    const hist = valuationHistory(space, '2025-12', '2026-03');
    expect(hist.map((h) => h.value)).toEqual([0, 400_000, 400_000, 460_000]);
    expect(hist[3]!.costBasis).toBe(400_000);
  });
});
