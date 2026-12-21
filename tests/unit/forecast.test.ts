import { describe, expect, it } from 'vitest';
import { compareScenarios, type ForecastBaseline, runForecast } from '../../src/core/forecast.ts';

/**
 * Hand-computed baseline (all values in paise):
 *   liquid ₹1,00,000 · income ₹50,000/mo · rent ₹20,000/mo · food ₹10,000/mo
 *   ⇒ net ₹20,000/mo; after 12 months liquid = 1,00,000 + 12 × 20,000 = ₹3,40,000.
 */
const baseline: ForecastBaseline = {
  currency: 'INR',
  startMonth: '2027-01',
  startLiquid: 10_000_000,
  startNetWorth: 10_000_000,
  months: 12,
  baseIncome: 5_000_000,
  baseExpenseByCategory: [
    { id: 'rent', name: 'Rent', monthly: 2_000_000 },
    { id: 'food', name: 'Food', monthly: 1_000_000 },
  ],
  historyExpenseStdDev: 1_000,
  liabilities: [],
};

describe('runForecast', () => {
  it('flat baseline matches the hand calculation', () => {
    const r = runForecast(baseline, { name: 'Baseline', months: 12 });
    expect(r.rows).toHaveLength(12);
    expect(r.rows[0]).toMatchObject({ month: '2027-01', income: 5_000_000, expense: 3_000_000, net: 2_000_000, liquid: 12_000_000 });
    expect(r.rows[11]!.month).toBe('2027-12');
    expect(r.summary.endLiquid).toBe(34_000_000);
    expect(r.summary.endNetWorth).toBe(34_000_000);
    expect(r.summary.totalIncome).toBe(60_000_000);
    expect(r.summary.totalExpense).toBe(36_000_000);
    // 3,40,000 / 30,000 = 11.33… → 11.3
    expect(r.summary.emergencyFundCoverageMonths).toBe(11.3);
    expect(r.disclaimer).toMatch(/not a prediction/i);
    expect(r.assumptions.length).toBeGreaterThan(3);
    expect(r.formulas.length).toBeGreaterThan(3);
  });

  it('rent +15% reduces 12-month savings by ₹36,000', () => {
    // rent 20,000 → 23,000 ⇒ net 17,000 ⇒ 1,00,000 + 12 × 17,000 = 3,04,000
    const r = runForecast(baseline, { name: 'Rent +15%', expenseChanges: [{ categoryId: 'rent', changeBp: 1500 }] });
    expect(r.summary.endLiquid).toBe(30_400_000);
    expect(r.rows[0]!.expense).toBe(3_300_000);
  });

  it('expense change applies from its start month only', () => {
    // 6 × 20,000 + 6 × 17,000 = 2,22,000 ⇒ 3,22,000
    const r = runForecast(baseline, { name: 'Later', expenseChanges: [{ categoryId: 'rent', changeBp: 1500, fromMonthOffset: 6 }] });
    expect(r.summary.endLiquid).toBe(32_200_000);
    expect(r.rows[5]!.expense).toBe(3_000_000);
    expect(r.rows[6]!.expense).toBe(3_300_000);
  });

  it('all-category change and additive stacking', () => {
    // all +10% and rent +5% ⇒ rent 20,000×1.15=23,000; food 11,000 ⇒ expense 34,000
    const r = runForecast(baseline, {
      name: 'Stack',
      expenseChanges: [
        { categoryId: null, changeBp: 1000 },
        { categoryId: 'rent', changeBp: 500 },
      ],
    });
    expect(r.rows[0]!.expense).toBe(3_400_000);
  });

  it('one-time shock and minimum liquidity', () => {
    // month 1: 1,00,000 + 20,000 − 1,50,000 = −30,000 (the minimum)
    const r = runForecast(baseline, { name: 'Shock', oneTimeShocks: [{ monthOffset: 0, amount: -15_000_000, label: 'Hospital bill' }] });
    expect(r.rows[0]!.liquid).toBe(-3_000_000);
    expect(r.summary.minLiquid).toBe(-3_000_000);
    expect(r.summary.minLiquidMonth).toBe('2027-01');
    expect(r.summary.endLiquid).toBe(34_000_000 - 15_000_000);
    expect(r.summary.totalShocks).toBe(-15_000_000);
  });

  it('annual-step income growth', () => {
    // months 1–12 income 50,000; months 13–24 income 55,000
    // net 12 × 20,000 + 12 × 25,000 = 5,40,000 ⇒ 6,40,000
    const r = runForecast(baseline, { name: 'Growth', months: 24, incomeGrowthBpPerYear: 1000 });
    expect(r.rows[11]!.income).toBe(5_000_000);
    expect(r.rows[12]!.income).toBe(5_500_000);
    expect(r.summary.endLiquid).toBe(64_000_000);
  });

  it('recurring changes are bounded by their window', () => {
    // −5,000 for months 3–5 (3 months) and +2,000 every month
    const r = runForecast(baseline, {
      name: 'Recurring',
      recurringChanges: [
        { label: 'Gym', monthlyAmount: -500_000, fromMonthOffset: 2, toMonthOffset: 4 },
        { label: 'Side gig', monthlyAmount: 200_000 },
      ],
    });
    // 3,40,000 − 15,000 + 24,000 = 3,49,000
    expect(r.summary.endLiquid).toBe(34_900_000);
    expect(r.rows[2]!.expense).toBe(3_500_000);
    expect(r.rows[5]!.expense).toBe(3_000_000);
  });

  it('amortises a small loan with hand-checked interest', () => {
    // ₹10,000 at 12% APR (1%/month), paying ₹3,000:
    //  m1 int 100.00 → bal 7,100.00 · m2 int 71.00 → 4,171.00 · m3 int 41.71 → 1,212.71
    //  m4 int 12.1271 → 12.13 (half-even) → final payment 1,224.84 → paid off
    //  total interest = 100 + 71 + 41.71 + 12.13 = 224.84
    const flat: ForecastBaseline = { ...baseline, startLiquid: 2_000_000, startNetWorth: 1_000_000, baseIncome: 0, baseExpenseByCategory: [], historyExpenseStdDev: 0 };
    const r = runForecast(flat, { name: 'Loan', months: 6, debtPlans: [{ label: 'Bike loan', balance: 1_000_000, aprBp: 1200, monthlyPayment: 300_000 }] });
    const d = r.summary.debtPayoff[0]!;
    expect(r.rows.map((x) => x.debtInterest)).toEqual([10_000, 7_100, 4_171, 1_213, 0, 0]);
    expect(d.totalInterest).toBe(22_484);
    expect(d.totalPaid).toBe(1_022_484);
    expect(d.payoffMonth).toBe('2027-04');
    expect(d.endBalance).toBe(0);
    expect(r.summary.endLiquid).toBe(2_000_000 - 1_022_484);
    // principal is net-worth neutral: only interest reduces net worth
    expect(r.summary.endNetWorth).toBe(1_000_000 - 22_484);
  });

  it('flags payments that never cover interest', () => {
    const r = runForecast(baseline, { name: 'Min', debtPlans: [{ label: 'Card', balance: 1_000_000, aprBp: 1200, monthlyPayment: 10_000 }] });
    expect(r.summary.debtPayoff[0]!.paymentTooLow).toBe(true);
    expect(r.summary.debtPayoff[0]!.payoffMonth).toBeNull();
    expect(r.summary.debtPayoff[0]!.endBalance).toBe(1_000_000);
  });

  it('rounds debt interest half-even', () => {
    // ₹2.50 at 12% → 0.025 → 0.02 (even); ₹1.50 → 0.015 → 0.02
    const z: ForecastBaseline = { ...baseline, baseIncome: 0, baseExpenseByCategory: [] };
    const a = runForecast(z, { name: 'a', months: 1, debtPlans: [{ label: 'x', balance: 250, aprBp: 1200, monthlyPayment: 1_000 }] });
    const b = runForecast(z, { name: 'b', months: 1, debtPlans: [{ label: 'y', balance: 150, aprBp: 1200, monthlyPayment: 1_000 }] });
    expect(a.summary.debtPayoff[0]!.totalInterest).toBe(2);
    expect(b.summary.debtPayoff[0]!.totalInterest).toBe(2);
  });

  it('sensitivity moves in the expected direction with exact values', () => {
    const s = runForecast(baseline, { name: 'S' }).sensitivity;
    // income ±10% ⇒ net 15,000 / 25,000; expenses ±10% ⇒ net 23,000 / 17,000
    expect(s).toEqual({ incomeMinus10: 28_000_000, incomePlus10: 40_000_000, expenseMinus10: 37_600_000, expensePlus10: 30_400_000 });
  });

  it('uncertainty band widens with √t', () => {
    const r = runForecast(baseline, { name: 'Band' });
    expect(r.rows[0]!.highBand - r.rows[0]!.liquid).toBe(1_000);
    expect(r.rows[3]!.liquid - r.rows[3]!.lowBand).toBe(2_000); // σ × √4
  });

  it('savings target and emergency fund timing', () => {
    // liquid hits 2,00,000 after 5 months; emergency target 6 × 30,000 = 1,80,000 met in month 4
    const r = runForecast(baseline, { name: 'T', savingsTarget: { amount: 20_000_000 }, emergencyFundMonths: 6 });
    expect(r.summary.monthsToSavingsTarget).toBe(5);
    expect(r.summary.emergencyFund).toEqual({ targetMonths: 6, targetAmount: 18_000_000, metAtMonth: '2027-04' });
    const never = runForecast(baseline, { name: 'N', savingsTarget: { amount: 1_000_000_000 } });
    expect(never.summary.monthsToSavingsTarget).toBeNull();
    const already = runForecast(baseline, { name: 'A', savingsTarget: { amount: 5_000_000 } });
    expect(already.summary.monthsToSavingsTarget).toBe(0);
  });

  it('validates specs', () => {
    expect(() => runForecast(baseline, { name: 'x', months: 0 })).toThrow();
    expect(() => runForecast(baseline, { name: 'x', months: 121 })).toThrow();
    expect(() => runForecast(baseline, { name: '', months: 1 })).toThrow();
    expect(() => runForecast(baseline, { name: 'x', oneTimeShocks: [{ monthOffset: 0, amount: 0.5, label: 'bad' }] })).toThrow();
  });

  it('compares scenarios against the first one', () => {
    const c = compareScenarios(baseline, [{ name: 'Base' }, { name: 'Rent +15%', expenseChanges: [{ categoryId: 'rent', changeBp: 1500 }] }]);
    expect(c.diffs).toEqual([
      { name: 'Base', endLiquidDiff: 0, endNetWorthDiff: 0 },
      { name: 'Rent +15%', endLiquidDiff: -3_600_000, endNetWorthDiff: -3_600_000 },
    ]);
    expect(() => compareScenarios(baseline, [])).toThrow();
  });
});
