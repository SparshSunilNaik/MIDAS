/**
 * v1.0 independent financial-correctness audit. Every expected value below is derived by hand
 * (arithmetic in comments) — never by calling the function under test a second time.
 * Amounts are minor units (paise for INR): ₹1 = 100.
 */
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { todayIn } from '../../src/core/dates.ts';
import { runForecast } from '../../src/core/forecast.ts';
import { LedgerError, validateDraft } from '../../src/core/ledger.ts';
import { MAX_AMOUNT_MINOR, MoneyError, parseAmount } from '../../src/core/money.ts';
import { categoryTotals, monthlyFlows, netWorthSeries, snapshot, unusualTransactions } from '../../src/db/analytics.ts';
import { commitImport, previewImport } from '../../src/db/imports.ts';
import {
  budgetStatus,
  createGoal,
  createRecurring,
  dueOccurrences,
  earmarkHealth,
  listGoals,
  moveGoal,
  setBudget,
  settleOccurrence,
} from '../../src/db/planning.ts';
import { createHolding, portfolioSummary, recordPrice, recordTrade } from '../../src/db/portfolio.ts';
import { buildBaseline, runScenario } from '../../src/db/scenarios.ts';
import type { Space } from '../../src/db/space.ts';
import { tempSpace } from '../helpers/space.ts';

let t: ReturnType<typeof tempSpace>;
let s: Space;
let A: Record<string, string>;

beforeEach(() => {
  t = tempSpace();
  s = t.space;
  const mk = (name: string, type: 'asset' | 'liability' | 'income' | 'expense', subtype?: string, currency?: string) =>
    s.createAccount({ name, type, subtype, currency }).id;
  A = {
    bank: mk('Bank', 'asset', 'bank'),
    wallet: mk('Wallet', 'asset', 'cash'),
    savings: mk('Savings', 'asset', 'savings'),
    fund: mk('Index Fund', 'asset', 'investment'),
    card: mk('Card', 'liability', 'credit_card'),
    loan: mk('Loan', 'liability', 'loan'),
    usd: mk('USD Bank', 'asset', 'bank', 'USD'),
    salary: mk('Salary', 'income'),
    groceries: mk('Groceries', 'expense'),
    shopping: mk('Shopping', 'expense'),
    rent: mk('Rent', 'expense'),
    interest: mk('Interest', 'expense'),
    usdFood: mk('USD Food', 'expense', undefined, 'USD'),
  };
  A.equity = s.openingEquity().id;
});
afterEach(() => t.cleanup());

const op = (o: Parameters<Space['postOperation']>[0]) => s.postOperation(o);
const R = (rupees: number) => Math.round(rupees * 100);

describe('Q1 — transfers are never income or expense', () => {
  it('asset↔asset, bank→card payment and card→bank cash advance leave cash flow untouched', () => {
    op({ type: 'income', date: '2026-03-01', description: 'Pay', amount: R(50_000), accountId: A.bank!, categoryId: A.salary! });
    op({ type: 'transfer', date: '2026-03-02', description: 'ATM', amount: R(2_000), fromAccountId: A.bank!, toAccountId: A.wallet! });
    op({ type: 'expense', date: '2026-03-03', description: 'Shoes', amount: R(3_000), accountId: A.card!, categoryId: A.shopping! });
    op({ type: 'transfer', date: '2026-03-10', description: 'Card bill', amount: R(3_000), fromAccountId: A.bank!, toAccountId: A.card! });
    op({ type: 'transfer', date: '2026-03-11', description: 'Cash advance', amount: R(1_000), fromAccountId: A.card!, toAccountId: A.bank! });
    op({ type: 'transfer', date: '2026-03-12', description: 'SIP', amount: R(5_000), fromAccountId: A.bank!, toAccountId: A.fund! });
    // only the salary (₹50,000) is income and only the shoes (₹3,000) are spending
    expect(monthlyFlows(s, '2026-03', '2026-03')).toEqual([{ month: '2026-03', income: 5_000_000, expense: 300_000, net: 4_700_000 }]);
    expect(categoryTotals(s, '2026-03-01', '2026-03-31', 'expense').map((c) => [c.name, c.total])).toEqual([['Shopping', 300_000]]);
    // bank: 50,000 − 2,000 − 3,000 + 1,000 − 5,000 = 41,000 ; card owes 3,000 − 3,000 + 1,000 = 1,000
    const b = s.balances();
    expect(b.get(A.bank!)).toBe(4_100_000);
    expect(b.get(A.card!)).toBe(100_000);
    // net worth = (41,000 + 2,000 + 5,000) − 1,000 = 47,000 = income 50,000 − spending 3,000 ✓
    expect(snapshot(s, '2026-03-31').netWorth).toBe(4_700_000);
  });
});

describe('Q2 — refunds reduce category spending, never income', () => {
  it('a partial refund nets the category and cash flow; a later larger refund makes that month negative', () => {
    op({ type: 'expense', date: '2026-04-05', description: 'Jacket', amount: R(5_000), accountId: A.card!, categoryId: A.shopping! });
    op({ type: 'refund', date: '2026-04-09', description: 'Jacket partial refund', amount: R(1_500), accountId: A.card!, categoryId: A.shopping! });
    // April shopping = 5,000 − 1,500 = 3,500; income untouched
    expect(monthlyFlows(s, '2026-04', '2026-04')[0]).toEqual({ month: '2026-04', income: 0, expense: 350_000, net: -350_000 });
    expect(categoryTotals(s, '2026-04-01', '2026-04-30', 'income')).toEqual([]);
    // card liability = 5,000 − 1,500 = 3,500 (a card refund reduces the debt)
    expect(s.balances().get(A.card!)).toBe(350_000);
    setBudget(s, { categoryId: A.shopping!, month: '2026-04', amount: R(4_000) });
    expect(budgetStatus(s, '2026-04')[0]).toMatchObject({ spent: 350_000, remaining: 50_000 });
    // May: the remaining 3,500 is refunded with no May purchases → May shopping is −3,500 (documented)
    op({ type: 'refund', date: '2026-05-02', description: 'Rest of refund', amount: R(3_500), accountId: A.card!, categoryId: A.shopping! });
    expect(monthlyFlows(s, '2026-05', '2026-05')[0]).toEqual({ month: '2026-05', income: 0, expense: -350_000, net: 350_000 });
    expect(categoryTotals(s, '2026-04-01', '2026-05-31', 'expense').map((c) => c.total)).toEqual([]); // 5,000 − 5,000 = 0 → omitted
    // the refund event travels from the market to the treasury/debt office with a refund label
    const ev = s.events().find((e) => e.payload.kind === 'refund')!;
    expect(ev.payload.from?.type).toBe('expense');
  });

  it('refund must target an expense category', () => {
    expect(() => op({ type: 'refund', date: '2026-04-09', description: 'x', amount: 1, accountId: A.bank!, categoryId: A.salary! })).toThrow(LedgerError);
  });
});

describe('Q3 — savings earmarks cannot exceed assets; later shortfalls are reported, never auto-fixed', () => {
  it('blocks over-allocation and flags a shortfall after spending', () => {
    op({ type: 'opening', date: '2026-01-01', description: 'Open', amount: R(10_000), accountId: A.savings!, equityId: A.equity! });
    const trip = createGoal(s, { name: 'Trip', target: R(8_000), accountId: A.savings! });
    const laptop = createGoal(s, { name: 'Laptop', target: R(5_000), accountId: A.savings! });
    moveGoal(s, trip.id, { amount: R(7_000), date: '2026-01-02' });
    // free = 10,000 − 7,000 = 3,000 → 3,000.01 must fail
    expect(() => moveGoal(s, laptop.id, { amount: R(3_000) + 1, date: '2026-01-02' })).toThrow(/earmark/);
    moveGoal(s, laptop.id, { amount: R(3_000), date: '2026-01-02' });
    expect(earmarkHealth(s)).toEqual([{ accountId: A.savings, accountName: 'Savings', currency: 'INR', balance: 1_000_000, earmarked: 1_000_000, free: 0, shortfall: 0 }]);
    const nwBefore = snapshot(s, '2026-01-31').netWorth;
    // earmarks never change net worth (no double counting)
    expect(nwBefore).toBe(1_000_000);
    // later spending from the earmarked account: balance 10,000 → 6,500 while earmarks stay 10,000
    op({ type: 'expense', date: '2026-01-05', description: 'Repair', amount: R(3_500), accountId: A.savings!, categoryId: A.shopping! });
    const h = earmarkHealth(s)[0]!;
    expect(h).toMatchObject({ balance: 650_000, earmarked: 1_000_000, free: -350_000, shortfall: 350_000 });
    expect(listGoals(s).every((g) => g.overEarmarked?.shortfall === 350_000)).toBe(true);
    // allocations were not touched
    expect(listGoals(s).map((g) => g.allocated)).toEqual([700_000, 300_000]);
    // further contributions are refused while there is no free balance; withdrawals still work
    expect(() => moveGoal(s, trip.id, { amount: 1, date: '2026-01-06' })).toThrow(/earmark/);
    moveGoal(s, trip.id, { amount: -R(3_500), date: '2026-01-06' });
    expect(earmarkHealth(s)[0]!.shortfall).toBe(0);
    // goal event carries stage transitions for the city
    const ev = s.events().filter((e) => e.type === 'goal.withdrawn').at(-1)!;
    expect(ev.payload).toMatchObject({ stageFrom: 'mature', stageTo: 'young', progressBp: 4375 }); // 3,500/8,000 = 43.75%
  });
});

describe('Q4 — reversals are netted consistently by every report', () => {
  it('cash flow, categories, budgets, net worth, unusual transactions all net a reversal', () => {
    op({ type: 'opening', date: '2026-02-01', description: 'Open', amount: R(100_000), accountId: A.bank!, equityId: A.equity! });
    for (const [d, amt] of [
      ['2026-02-03', 1_000],
      ['2026-02-10', 1_100],
      ['2026-02-17', 900],
      ['2026-02-24', 1_000],
    ] as const)
      op({ type: 'expense', date: d, description: 'Weekly shop', amount: R(amt), accountId: A.bank!, categoryId: A.groceries! });
    const typo = op({ type: 'expense', date: '2026-02-25', description: 'Typo 10x', amount: R(10_000), accountId: A.bank!, categoryId: A.groceries! });
    // before reversal: 10,000 is ≥ 3 × median(1,000) → unusual
    expect(unusualTransactions(s, '2026-02-01', '2026-02-28').map((u) => u.entryId)).toEqual([typo.entry.id]);
    s.reverse(typo.entry.id, { date: '2026-02-26', reason: 'typo' });
    // groceries = 1,000 + 1,100 + 900 + 1,000 = 4,000
    expect(monthlyFlows(s, '2026-02', '2026-02')[0]!.expense).toBe(400_000);
    expect(categoryTotals(s, '2026-02-01', '2026-02-28')[0]!.total).toBe(400_000);
    setBudget(s, { categoryId: A.groceries!, month: '2026-02', amount: R(5_000) });
    expect(budgetStatus(s, '2026-02')[0]).toMatchObject({ spent: 400_000, status: 'warning' }); // 4,000/5,000 = 80% → warning threshold
    // net worth = 100,000 − 4,000 = 96,000
    expect(netWorthSeries(s, '2026-02', '2026-02')[0]!.netWorth).toBe(9_600_000);
    expect(unusualTransactions(s, '2026-02-01', '2026-02-28')).toEqual([]);
  });

  it('a reversal dated in a later month moves the correction into that month (documented)', () => {
    const e = op({ type: 'expense', date: '2026-01-31', description: 'Wrong', amount: R(700), accountId: A.bank!, categoryId: A.rent! });
    s.reverse(e.entry.id, { date: '2026-02-01' });
    expect(monthlyFlows(s, '2026-01', '2026-02').map((f) => f.expense)).toEqual([70_000, -70_000]);
    expect(monthlyFlows(s, '2026-01', '2026-02').reduce((x, f) => x + f.expense, 0)).toBe(0);
  });
});

describe('Q5 — month boundaries and time zones', () => {
  it('Jan 31 and Feb 1 land in their own months; leap day counts in February', () => {
    op({ type: 'expense', date: '2026-01-31', description: 'a', amount: 111, accountId: A.bank!, categoryId: A.rent! });
    op({ type: 'expense', date: '2026-02-01', description: 'b', amount: 222, accountId: A.bank!, categoryId: A.rent! });
    op({ type: 'expense', date: '2028-02-29', description: 'c', amount: 333, accountId: A.bank!, categoryId: A.rent! });
    expect(monthlyFlows(s, '2026-01', '2026-02').map((f) => f.expense)).toEqual([111, 222]);
    expect(monthlyFlows(s, '2028-02', '2028-03').map((f) => f.expense)).toEqual([333, 0]);
  });

  it('"today" follows the given zone: 20:00 UTC on Jan 31 is already Feb 1 in Kolkata', () => {
    const now = new Date('2026-01-31T20:00:00Z');
    expect(todayIn('UTC', now)).toBe('2026-01-31');
    expect(todayIn('Asia/Kolkata', now)).toBe('2026-02-01'); // UTC+05:30 → 01:30 next day
    expect(todayIn('America/Los_Angeles', now)).toBe('2026-01-31');
  });

  it('budget rollover carries exactly across the year boundary', () => {
    setBudget(s, { categoryId: A.groceries!, month: '2025-12', amount: R(1_000), rollover: true });
    op({ type: 'expense', date: '2025-12-31', description: 'NYE', amount: R(1_200), accountId: A.bank!, categoryId: A.groceries! });
    op({ type: 'expense', date: '2026-01-01', description: 'NYD', amount: R(300), accountId: A.bank!, categoryId: A.groceries! });
    // Dec: avail 1,000, spent 1,200 → carry −200 ; Jan: avail 1,000 − 200 = 800, spent 300, remaining 500
    expect(budgetStatus(s, '2026-01')[0]).toMatchObject({ carry: -20_000, available: 80_000, spent: 30_000, remaining: 50_000 });
  });
});

describe('Q6 — recurring occurrences cannot post twice, even concurrently', () => {
  it('four workers settling the same occurrence produce one entry', async () => {
    const r = createRecurring(s, { name: 'Rent', opType: 'expense', amount: R(25_000), accountId: A.bank!, counterId: A.rent!, frequency: 'monthly', anchorDate: '2026-03-01' });
    const settle = () =>
      new Promise<string | null>((resolve, reject) => {
        const w = new Worker(new URL('../fixtures/workers/audit-settle-worker.ts', import.meta.url), { workerData: { path: s.path, id: r.id, date: '2026-03-01' } });
        w.once('message', resolve);
        w.once('error', reject);
      });
    const ids = await Promise.all([settle(), settle(), settle(), settle()]);
    expect(new Set(ids).size).toBe(1);
    expect(s.listEntries().total).toBe(1);
    expect(s.balances().get(A.rent!)).toBe(2_500_000);
    expect(dueOccurrences(s, '2026-03-15')).toEqual([]);
  });
});

describe('Q8 — very large amounts', () => {
  it('accepts exactly 10^14 minor units and rejects one more', () => {
    expect(MAX_AMOUNT_MINOR).toBe(100_000_000_000_000);
    expect(parseAmount('10,00,00,00,00,000.00', 'INR')).toBe(MAX_AMOUNT_MINOR); // ₹10^12 (1 lakh crore) = 10^14 paise
    expect(() => parseAmount('1000000000000.01', 'INR')).toThrow(/too large/);
    expect(() => parseAmount('100000000000001', 'JPY')).toThrow(/too large/); // 10^14 + 1 yen
    const accounts = s.accountMap();
    expect(() =>
      validateDraft(
        { date: '2026-01-01', description: 'x', kind: 'general', currency: 'INR', lines: [{ accountId: A.bank!, amount: MAX_AMOUNT_MINOR + 1 }, { accountId: A.salary!, amount: -(MAX_AMOUNT_MINOR + 1) }] },
        accounts,
      ),
    ).toThrow(expect.objectContaining({ code: 'amount_too_large' }));
    expect(() => createGoal(s, { name: 'Moon', target: MAX_AMOUNT_MINOR + 1 })).toThrow(MoneyError);
  });

  it('sums of maximum-size lines stay exact', () => {
    for (let i = 0; i < 3; i++) op({ type: 'income', date: '2026-01-01', description: 'Big', amount: MAX_AMOUNT_MINOR, accountId: A.bank!, categoryId: A.salary! });
    // 3 × 10^14 = 3 × 10^14 exactly (< 2^53 ≈ 9.007 × 10^15)
    expect(s.balances().get(A.bank!)).toBe(300_000_000_000_000);
    expect(monthlyFlows(s, '2026-01', '2026-01')[0]!.income).toBe(300_000_000_000_000);
  });
});

describe('Q9 — currency precision and separation', () => {
  it('USD never mixes into INR totals; precision follows each currency', () => {
    op({ type: 'opening', date: '2026-01-01', description: 'INR', amount: R(1_000), accountId: A.bank!, equityId: A.equity! });
    const usdEquity = s.openingEquity('USD').id;
    op({ type: 'opening', date: '2026-01-01', description: 'USD', amount: 50_000, accountId: A.usd!, equityId: usdEquity }); // $500.00
    op({ type: 'expense', date: '2026-01-02', description: 'Lunch', amount: 1_250, accountId: A.usd!, categoryId: A.usdFood! }); // $12.50
    const snap = snapshot(s, '2026-01-31');
    expect(snap.liquid).toBe(100_000); // INR only
    expect(snap.monthExpense).toBe(0); // USD lunch is not INR spending
    expect(snap.otherCurrencies).toEqual([{ currency: 'USD', assets: 48_750, liabilities: 0 }]);
    expect(() => op({ type: 'transfer', date: '2026-01-03', description: 'FX', amount: 100, fromAccountId: A.bank!, toAccountId: A.usd! })).toThrow(/currency|INR|USD/i);
    expect(() => parseAmount('1.5', 'JPY')).toThrow();
    expect(parseAmount('1.005', 'KWD')).toBe(1005);
  });
});

describe('Q10/Q11 — book net worth vs portfolio market value; liabilities are never assets', () => {
  it('keeps manual portfolio values out of book net worth and treats liabilities with the right sign', () => {
    op({ type: 'opening', date: '2026-01-01', description: 'Open', amount: R(20_000), accountId: A.bank!, equityId: A.equity! });
    op({ type: 'opening', date: '2026-01-01', description: 'Loan', amount: R(8_000), accountId: A.loan!, equityId: A.equity! });
    op({ type: 'expense', date: '2026-01-05', description: 'Card meal', amount: R(1_000), accountId: A.card!, categoryId: A.groceries! });
    op({ type: 'repayment', date: '2026-01-20', description: 'EMI', amount: R(1_100), interest: R(100), liabilityId: A.loan!, accountId: A.bank!, interestCategoryId: A.interest! });
    const snap = snapshot(s, '2026-01-31');
    // assets: bank 20,000 − 1,100 = 18,900 ; liabilities: loan 8,000 − 1,000 = 7,000 + card 1,000 = 8,000
    expect(snap).toMatchObject({ liquid: 1_890_000, liabilities: 800_000, netWorth: 1_090_000 });
    // net worth change = −meal 1,000 − interest 100 = −1,100 vs opening 12,000 → 10,900 ✓
    expect(snap.monthExpense).toBe(110_000);
    const h = createHolding(s, { name: 'Synthetic ETF', symbol: 'SETF', assetClass: 'etf' });
    recordTrade(s, h.id, { date: '2026-01-10', side: 'buy', quantity: '10', unitPrice: '100.00' });
    recordPrice(s, h.id, { date: '2026-01-30', unitPrice: '130.00' });
    expect(portfolioSummary(s, '2026-01-31')).toMatchObject({ marketValue: 130_000, costBasisPriced: 100_000, unrealized: 30_000 });
    expect(snapshot(s, '2026-01-31').netWorth).toBe(1_090_000); // unchanged: the tracker is off-ledger
    // the forecast's liquid start excludes the card; liabilities list carries positive balances
    const b = buildBaseline(s, { today: '2026-02-15' }).baseline;
    expect(b.startLiquid).toBe(1_890_000);
    expect(b.liabilities.map((l) => l.balance).sort((x, y) => x - y)).toEqual([100_000, 700_000]);
  });
});

describe('Q12 — imports never silently duplicate', () => {
  const mapping = { date: 'Date', description: 'Description', amount: 'Amount', dateFormat: 'YYYY-MM-DD' as const, amountSign: 'positive_is_inflow' as const, decimalSeparator: '.' as const };
  it('re-import posts nothing; identical rows in one file both post; a matching manual entry is flagged', () => {
    op({ type: 'expense', date: '2026-06-03', description: 'Corner Cafe', amount: R(250), accountId: A.bank!, categoryId: A.groceries! });
    const text = 'Date,Description,Amount\n2026-06-01,Tea stall,-20.00\n2026-06-01,Tea stall,-20.00\n2026-06-03,Corner Cafe,-250.00\n';
    const input = { fileName: 'a.csv', text, accountId: A.bank!, mapping, defaultExpenseCategoryId: A.groceries!, defaultIncomeCategoryId: A.salary! };
    const p = previewImport(s, input);
    expect(p.rows.map((r) => r.status)).toEqual(['ready', 'ready', 'duplicate']);
    const c = commitImport(s, input, { confirm: true });
    expect(c.posted).toBe(2); // two genuinely identical teas; the café row matched the manual entry
    const again = commitImport(s, input, { confirm: true });
    expect(again.posted).toBe(0);
    // groceries = 250 + 20 + 20 = 290
    expect(s.balances().get(A.groceries!)).toBe(29_000);
  });
});

describe('Forecast — independent 6-month recomputation', () => {
  it('matches a hand-computed projection with growth, rent change, shock, debt plan and SIP flows', () => {
    const baseline = {
      currency: 'INR',
      startMonth: '2027-01',
      startLiquid: 1_000_000, // ₹10,000
      startNetWorth: 500_000,
      months: 6,
      baseIncome: 500_000, // ₹5,000
      baseExpenseByCategory: [
        { id: 'rent', name: 'Rent', monthly: 200_000 },
        { id: 'food', name: 'Food', monthly: 100_000 },
      ],
      historyExpenseStdDev: 0,
      liabilities: [{ id: 'loan', name: 'Loan', balance: 120_000 }],
      otherLiquidFlows: [
        { id: 'fund', name: 'Index Fund', monthly: -50_000 }, // ₹500/month SIP
        { id: 'loan', name: 'Loan', monthly: -30_000 }, // replaced by the debt plan below
      ],
    };
    const r = runForecast(baseline, {
      name: 'audit',
      months: 6,
      incomeGrowthBpPerYear: 1000, // no anniversary within 6 months → no effect
      expenseChanges: [{ categoryId: 'rent', changeBp: 1500, fromMonthOffset: 2 }],
      oneTimeShocks: [{ monthOffset: 4, amount: -200_000, label: 'Repair' }],
      debtPlans: [{ liabilityId: 'loan', label: 'Loan', balance: 120_000, aprBp: 1200, monthlyPayment: 50_000 }],
    });
    // Debt at 12% APR → monthly rate 1%:
    //  m1 interest 1,200 (120,000 × 1%) pay 50,000 → bal 71,200
    //  m2 interest 712 pay 50,000 → bal 21,912
    //  m3 interest 219.12 → round(21,912 × 0.01 = 219.12) = 219 → pay min(50,000, 22,131) = 22,131 → 0
    // Expenses: m1-2 300,000 ; m3-6 rent 200,000 + 30,000 = 230,000 → 330,000
    // Other flows: only the SIP −50,000 (loan flow replaced by the plan)
    // net m1 = 500,000 − 300,000 − 50,000 − 50,000 = 100,000
    // net m2 = 500,000 − 300,000 − 50,000 − 50,000 = 100,000
    // net m3 = 500,000 − 330,000 − 22,131 − 50,000 = 97,869
    // net m4 = 500,000 − 330,000 − 50,000 = 120,000
    // net m5 = 120,000 − 200,000 (shock) = −80,000
    // net m6 = 120,000
    expect(r.rows.map((x) => x.net)).toEqual([100_000, 100_000, 97_869, 120_000, -80_000, 120_000]);
    // liquid = 1,000,000 + Σ net (457,869) = 1,457,869
    expect(r.summary.endLiquid).toBe(1_457_869);
    // net worth ignores principal and SIP (balance-sheet moves): Σ(income − expense + shock − interest)
    //  = 6×500,000 − (2×300,000 + 4×330,000) − 200,000 − (1,200 + 712 + 219)
    //  = 3,000,000 − 1,920,000 − 200,000 − 2,131 = 877,869 → 500,000 + 877,869 = 1,377,869
    expect(r.summary.endNetWorth).toBe(1_377_869);
    expect(r.summary.debtPayoff[0]).toMatchObject({ payoffMonth: '2027-03', totalInterest: 2_131, totalPaid: 122_131 });
    expect(r.summary.totalOtherFlows).toBe(-300_000);
    expect(r.assumptions.join(' ')).toMatch(/Index Fund/);
  });

  it('baseline captures recurring investment transfers and averages only months with history', () => {
    // history: Nov and Dec 2026 only (a new space), viewed from 2027-01-10 with a 6-month look-back
    for (const m of ['2026-11', '2026-12']) {
      op({ type: 'income', date: `${m}-01`, description: 'Pay', amount: R(60_000), accountId: A.bank!, categoryId: A.salary! });
      op({ type: 'expense', date: `${m}-03`, description: 'Rent', amount: R(20_000), accountId: A.bank!, categoryId: A.rent! });
      op({ type: 'transfer', date: `${m}-05`, description: 'SIP', amount: R(10_000), fromAccountId: A.bank!, toAccountId: A.fund! });
      op({ type: 'transfer', date: `${m}-06`, description: 'Save', amount: R(5_000), fromAccountId: A.bank!, toAccountId: A.savings! }); // liquid→liquid: not a flow
    }
    const info = buildBaseline(s, { today: '2027-01-10', lookbackMonths: 6 });
    expect(info.lookbackMonths).toBe(2);
    expect(info.baseline.baseIncome).toBe(6_000_000); // not 60,000 × 2 / 6
    expect(info.baseline.otherLiquidFlows).toEqual([{ id: A.fund, name: 'Index Fund', monthly: -1_000_000 }]);
    // liquid now: (60,000 − 20,000 − 10,000) × 2 = 60,000 (bank 50,000 + savings 10,000)
    const r = runScenario(s, { name: 'b', months: 3 }, { today: '2027-01-10', emit: false }).result;
    // each month: 60,000 − 20,000 − 10,000 = +30,000 → 60,000 + 90,000 = 1,50,000
    expect(r.summary.endLiquid).toBe(15_000_000);
    expect(s.listEntries().total).toBe(8); // scenarios never post
  });
});

describe('Opening balances, borrowing, multi-line entries and reconciliation', () => {
  it('overdraft opening, liability opening, borrowing and a split purchase keep the books exact', () => {
    // overdrawn bank: natural balance −1,500 (amount may be negative for openings)
    op({ type: 'opening', date: '2026-01-01', description: 'Overdraft', amount: -R(1_500), accountId: A.bank!, equityId: A.equity! });
    op({ type: 'opening', date: '2026-01-01', description: 'Loan owed', amount: R(10_000), accountId: A.loan!, equityId: A.equity! });
    op({ type: 'borrow', date: '2026-01-02', description: 'Top-up loan', amount: R(4_000), liabilityId: A.loan!, accountId: A.bank! });
    // split: ₹1,200 groceries + ₹800 shopping paid from bank in one balanced entry
    s.post({
      date: '2026-01-03',
      description: 'Hypermarket split',
      kind: 'general',
      currency: 'INR',
      lines: [
        { accountId: A.groceries!, amount: R(1_200) },
        { accountId: A.shopping!, amount: R(800) },
        { accountId: A.bank!, amount: -R(2_000) },
      ],
    });
    const b = s.balances();
    expect(b.get(A.bank!)).toBe(-R(1_500) + R(4_000) - R(2_000)); // = 50,000 → ₹500
    expect(b.get(A.loan!)).toBe(R(14_000));
    // equity (natural, credit-positive) = −1,500 (overdraft debits equity) − 10,000 = −11,500
    expect(b.get(A.equity!)).toBe(-R(11_500));
    // borrowing is not income
    expect(monthlyFlows(s, '2026-01', '2026-01')[0]).toEqual({ month: '2026-01', income: 0, expense: R(2_000), net: -R(2_000) });
    // net worth = 500 − 14,000 = −13,500 = equity −11,500 − spending 2,000 ✓
    expect(snapshot(s, '2026-01-31').netWorth).toBe(-R(13_500));
    const tb = s.trialBalance();
    expect(tb.reduce((x, r) => x + r.debit, 0)).toBe(tb.reduce((x, r) => x + r.credit, 0));
  });

  it('reconciliation totals partition the book balance exactly', () => {
    const a = op({ type: 'income', date: '2026-01-01', description: 'Pay', amount: R(9_000), accountId: A.bank!, categoryId: A.salary! });
    const e = op({ type: 'expense', date: '2026-01-02', description: 'Rent', amount: R(4_000), accountId: A.bank!, categoryId: A.rent! });
    op({ type: 'expense', date: '2026-01-03', description: 'Snack', amount: R(50), accountId: A.bank!, categoryId: A.groceries! });
    s.setReconciliation([a.entry.lines.find((l) => l.accountId === A.bank)!.id], 'reconciled', '2026-01-31');
    s.setReconciliation([e.entry.lines.find((l) => l.accountId === A.bank)!.id], 'cleared', null);
    // reconciled 9,000 + cleared −4,000 + uncleared −50 = 4,950 = book balance
    expect(s.reconciliationSummary(A.bank!)).toMatchObject({ reconciled: R(9_000), cleared: -R(4_000), uncleared: -R(50), total: R(4_950) });
    expect(s.balances().get(A.bank!)).toBe(R(4_950));
  });
});
