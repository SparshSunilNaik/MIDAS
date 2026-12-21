/**
 * Deterministic, explainable monthly cash-flow projection.
 *
 * This is a what-if calculator, NOT investment advice and NOT a prediction. Every number is
 * derived from explicit inputs with integer minor-unit arithmetic. Hypothetical worlds are
 * computed in memory only and never touch the ledger.
 *
 * Design decisions:
 *  - Income growth is applied as an ANNUAL STEP: the monthly income is multiplied by
 *    (1 + g) at the start of projection months 12, 24, 36, … (each step rounded half-even
 *    once). This keeps every intermediate value an exact integer and is easy to verify by hand.
 *  - Expense changes for the same category are ADDITIVE in basis points (two +10% changes
 *    active at once = +20% of the base, not +21%).
 *  - Debt interest per month = round_half_even(balance × APR / 12 / 10 000). The principal part
 *    of a payment is net-worth neutral (asset ↓, liability ↓); only interest reduces net worth.
 *  - Recurring balance-sheet movements seen in history (e.g. a monthly SIP into an investment
 *    account, loan principal repayments) continue as `otherFlows`: they move liquid money but
 *    leave net worth unchanged. A debt plan for a liability replaces that liability's
 *    historical principal flow so it is not counted twice.
 *  - The uncertainty band is a HEURISTIC: ±σ·√t where σ is the population standard deviation
 *    of historical monthly expenses and t the month index. It is not a confidence interval and
 *    makes no probability claim.
 */
import { z } from 'zod';
import { addMonthsToMonth } from './dates.ts';
import { applyBasisPoints, assertMinor, divRound, formatMoney } from './money.ts';

export interface ForecastBaseline {
  currency: string;
  /** First projected month (YYYY-MM). */
  startMonth: string;
  startLiquid: number;
  startNetWorth: number;
  months: number;
  baseIncome: number;
  baseExpenseByCategory: { id: string; name: string; monthly: number }[];
  historyExpenseStdDev: number;
  liabilities: { id: string; name: string; balance: number }[];
  /**
   * Average monthly movements between liquid accounts and non-liquid balance-sheet accounts
   * (investment transfers, loan principal, borrowing) that are neither income nor expense.
   * Negative = money leaving liquid accounts. They change liquid balance but not net worth.
   * Optional for backwards compatibility (treated as none).
   */
  otherLiquidFlows?: { id: string; name: string; monthly: number }[];
}

const minor = z.number().int().refine((n) => Number.isSafeInteger(n), 'must be a safe integer');
const offset = z.number().int().min(0).max(119);
const bp = z.number().int().min(-10_000).max(100_000);

export const ScenarioSpecSchema = z.object({
  name: z.string().trim().min(1).max(80),
  months: z.number().int().min(1).max(120).default(12),
  incomeGrowthBpPerYear: z.number().int().min(-10_000).max(100_000).default(0),
  expenseChanges: z
    .array(z.object({ categoryId: z.string().max(80).nullable().default(null), changeBp: bp, fromMonthOffset: offset.default(0) }))
    .max(50)
    .default([]),
  oneTimeShocks: z.array(z.object({ monthOffset: offset, amount: minor, label: z.string().trim().min(1).max(80) })).max(50).default([]),
  recurringChanges: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(80),
        monthlyAmount: minor,
        fromMonthOffset: offset.default(0),
        toMonthOffset: offset.nullable().optional(),
      }),
    )
    .max(50)
    .default([]),
  debtPlans: z
    .array(
      z.object({
        liabilityId: z.string().max(80).nullable().optional(),
        label: z.string().trim().min(1).max(80),
        balance: minor.refine((n) => n >= 0, 'balance must be ≥ 0'),
        aprBp: z.number().int().min(0).max(100_000),
        monthlyPayment: minor.refine((n) => n >= 0, 'payment must be ≥ 0'),
      }),
    )
    .max(20)
    .default([]),
  savingsTarget: z.object({ amount: minor }).nullable().optional(),
  emergencyFundMonths: z.number().int().min(1).max(36).nullable().optional(),
});

export type ScenarioSpec = z.output<typeof ScenarioSpecSchema>;
export type ScenarioSpecInput = z.input<typeof ScenarioSpecSchema>;

export function parseScenarioSpec(input: unknown): ScenarioSpec {
  return ScenarioSpecSchema.parse(input);
}

export interface ForecastRow {
  month: string;
  income: number;
  expense: number;
  debtPayments: number;
  debtInterest: number;
  shocks: number;
  /** Continuing historical balance-sheet transfers (investing, loan principal); negative = outflow. */
  otherFlows: number;
  net: number;
  liquid: number;
  netWorth: number;
  lowBand: number;
  highBand: number;
}

export interface DebtPayoff {
  label: string;
  liabilityId: string | null;
  startBalance: number;
  endBalance: number;
  totalInterest: number;
  totalPaid: number;
  payoffMonth: string | null;
  /** True when the payment never exceeds the monthly interest (balance cannot fall). */
  paymentTooLow: boolean;
}

export interface ForecastSummary {
  endLiquid: number;
  endNetWorth: number;
  totalIncome: number;
  totalExpense: number;
  totalDebtPayments: number;
  totalShocks: number;
  totalOtherFlows: number;
  minLiquid: number;
  minLiquidMonth: string;
  monthsToSavingsTarget: number | null;
  emergencyFundCoverageMonths: number | null;
  emergencyFund: { targetMonths: number; targetAmount: number; metAtMonth: string | null } | null;
  debtPayoff: DebtPayoff[];
}

export interface Sensitivity {
  incomeMinus10: number;
  incomePlus10: number;
  expenseMinus10: number;
  expensePlus10: number;
}

export interface ForecastResult {
  name: string;
  currency: string;
  rows: ForecastRow[];
  summary: ForecastSummary;
  sensitivity: Sensitivity;
  assumptions: string[];
  formulas: { name: string; expression: string }[];
  disclaimer: string;
}

export const FORECAST_FORMULAS: { name: string; expression: string }[] = [
  { name: 'Income (month t)', expression: 'baseIncome × (1 + g)^⌊t/12⌋, each annual step rounded half-even; + positive recurring changes' },
  { name: 'Expense (month t)', expression: 'Σ_category base × (1 + Σ active changeBp / 10 000); + |negative recurring changes|' },
  { name: 'Debt interest', expression: 'round_half_even(balance × APR / 12 / 10 000)' },
  { name: 'Debt payment', expression: 'min(monthlyPayment, balance + interest)' },
  { name: 'Other liquid flows', expression: 'Σ historical monthly averages of transfers between liquid and non-liquid balance-sheet accounts (investments, loan principal), excluding liabilities covered by a debt plan' },
  { name: 'Net (month t)', expression: 'income − expense + shocks − debtPayments + otherFlows  (= change in liquid balance)' },
  { name: 'Liquid (month t)', expression: 'liquid(t−1) + net(t)' },
  { name: 'Net worth (month t)', expression: 'netWorth(t−1) + income − expense + shocks − debtInterest' },
  { name: 'Uncertainty band', expression: 'liquid(t) ± round(σ_expense × √(t+1))  — heuristic, not a probability' },
  { name: 'Emergency-fund coverage', expression: 'endLiquid ÷ average projected monthly expense' },
];

const DISCLAIMER =
  'Hypothetical projection from explicit assumptions. Not a prediction, guarantee or financial advice. ' +
  'No ledger entries are created by running a scenario.';

interface Knobs {
  incomeFactorBp: number;
  expenseFactorBp: number;
}

function project(baseline: ForecastBaseline, spec: ScenarioSpec, knobs: Knobs) {
  const months = spec.months;
  const baseIncome = applyBasisPoints(baseline.baseIncome, 10_000 + knobs.incomeFactorBp);
  const cats = baseline.baseExpenseByCategory.map((c) => ({ ...c, monthly: applyBasisPoints(c.monthly, 10_000 + knobs.expenseFactorBp) }));
  const debts = spec.debtPlans.map((d) => ({ ...d, bal: d.balance, interest: 0, paid: 0, payoff: null as string | null, tooLow: false }));
  const planned = new Set(spec.debtPlans.map((d) => d.liabilityId).filter((x): x is string => !!x));
  const otherFlow = (baseline.otherLiquidFlows ?? []).filter((f) => !planned.has(f.id)).reduce((s, f) => s + f.monthly, 0);
  let liquid = baseline.startLiquid;
  let netWorth = baseline.startNetWorth;
  let income = baseIncome;
  const rows: ForecastRow[] = [];
  for (let t = 0; t < months; t++) {
    const month = addMonthsToMonth(baseline.startMonth, t);
    if (t > 0 && t % 12 === 0 && spec.incomeGrowthBpPerYear !== 0) {
      income = income + applyBasisPoints(income, spec.incomeGrowthBpPerYear);
    }
    let monthIncome = income;
    let monthExpense = 0;
    for (const c of cats) {
      let changeBp = 0;
      for (const ch of spec.expenseChanges) {
        if (t >= ch.fromMonthOffset && (ch.categoryId === null || ch.categoryId === c.id)) changeBp += ch.changeBp;
      }
      monthExpense += c.monthly + applyBasisPoints(c.monthly, changeBp);
    }
    for (const rc of spec.recurringChanges) {
      const to = rc.toMonthOffset ?? Number.POSITIVE_INFINITY;
      if (t >= rc.fromMonthOffset && t <= to) {
        if (rc.monthlyAmount >= 0) monthIncome += rc.monthlyAmount;
        else monthExpense += -rc.monthlyAmount;
      }
    }
    const shocks = spec.oneTimeShocks.filter((s) => s.monthOffset === t).reduce((s, x) => s + x.amount, 0);
    let debtPayments = 0;
    let debtInterest = 0;
    for (const d of debts) {
      if (d.bal <= 0) continue;
      const interest = Number(divRound(BigInt(d.bal) * BigInt(d.aprBp), 120_000n, 'half-even'));
      const payment = Math.min(d.monthlyPayment, d.bal + interest);
      if (payment <= interest) d.tooLow = true;
      d.bal = d.bal + interest - payment;
      d.interest += interest;
      d.paid += payment;
      debtPayments += payment;
      debtInterest += interest;
      if (d.bal === 0 && d.payoff === null) d.payoff = month;
    }
    const net = monthIncome - monthExpense + shocks - debtPayments + otherFlow;
    liquid += net;
    netWorth += monthIncome - monthExpense + shocks - debtInterest;
    assertMinor(liquid, 'projected liquid');
    assertMinor(netWorth, 'projected net worth');
    const band = Math.round(baseline.historyExpenseStdDev * Math.sqrt(t + 1));
    rows.push({ month, income: monthIncome, expense: monthExpense, debtPayments, debtInterest, shocks, otherFlows: otherFlow, net, liquid, netWorth, lowBand: liquid - band, highBand: liquid + band });
  }
  return { rows, debts };
}

export function runForecast(baseline: ForecastBaseline, specInput: ScenarioSpecInput | ScenarioSpec): ForecastResult {
  const spec = parseScenarioSpec(specInput);
  const { rows, debts } = project(baseline, spec, { incomeFactorBp: 0, expenseFactorBp: 0 });
  const sum = (k: keyof ForecastRow) => rows.reduce((s, r) => s + (r[k] as number), 0);
  const last = rows[rows.length - 1]!;
  let minRow = rows[0]!;
  for (const r of rows) if (r.liquid < minRow.liquid) minRow = r;
  const totalExpense = sum('expense');
  const avgExpense = Math.round(totalExpense / rows.length);

  let monthsToSavingsTarget: number | null = null;
  if (spec.savingsTarget) {
    if (baseline.startLiquid >= spec.savingsTarget.amount) monthsToSavingsTarget = 0;
    else {
      const idx = rows.findIndex((r) => r.liquid >= spec.savingsTarget!.amount);
      monthsToSavingsTarget = idx === -1 ? null : idx + 1;
    }
  }
  let emergencyFund: ForecastSummary['emergencyFund'] = null;
  if (spec.emergencyFundMonths) {
    const targetAmount = avgExpense * spec.emergencyFundMonths;
    emergencyFund = { targetMonths: spec.emergencyFundMonths, targetAmount, metAtMonth: rows.find((r) => r.liquid >= targetAmount)?.month ?? null };
  }
  const sens = (k: Knobs) => {
    const r = project(baseline, spec, k).rows;
    return r[r.length - 1]!.liquid;
  };
  const cur = baseline.currency;
  const fm = (v: number) => formatMoney(v, cur);
  const assumptions: string[] = [
    `Projection covers ${spec.months} month(s) starting ${baseline.startMonth}, in ${cur} only (no currency conversion).`,
    `Starting liquid balance ${fm(baseline.startLiquid)} and net worth ${fm(baseline.startNetWorth)} come from posted ledger balances.`,
    `Base monthly income ${fm(baseline.baseIncome)} and base monthly expenses ${fm(baseline.baseExpenseByCategory.reduce((s, c) => s + c.monthly, 0))} are historical averages, assumed constant unless changed below.`,
    ...(() => {
      const planned = new Set(spec.debtPlans.map((d) => d.liabilityId).filter(Boolean));
      const flows = (baseline.otherLiquidFlows ?? []).filter((f) => !planned.has(f.id) && f.monthly !== 0);
      return flows.length
        ? [
            `Historical balance-sheet transfers continue: ${flows.map((f) => `${f.name} ${f.monthly < 0 ? '−' : '+'}${fm(Math.abs(f.monthly))}/month`).join(', ')}. They move liquid money but do not change net worth.`,
          ]
        : [];
    })(),
    spec.incomeGrowthBpPerYear !== 0
      ? `Income changes by ${(spec.incomeGrowthBpPerYear / 100).toFixed(2)}% at each 12-month anniversary (annual step).`
      : 'No income growth is assumed.',
    ...spec.expenseChanges.map((c) => {
      const cat = c.categoryId ? (baseline.baseExpenseByCategory.find((x) => x.id === c.categoryId)?.name ?? 'Unknown category') : 'All categories';
      return `${cat}: ${c.changeBp >= 0 ? '+' : ''}${(c.changeBp / 100).toFixed(2)}% from month ${c.fromMonthOffset + 1}.`;
    }),
    ...spec.oneTimeShocks.map((s) => `One-time ${s.amount >= 0 ? 'inflow' : 'outflow'} "${s.label}" of ${fm(Math.abs(s.amount))} in month ${s.monthOffset + 1}.`),
    ...spec.recurringChanges.map(
      (r) =>
        `Recurring ${r.monthlyAmount >= 0 ? 'inflow' : 'outflow'} "${r.label}" of ${fm(Math.abs(r.monthlyAmount))}/month from month ${r.fromMonthOffset + 1}` +
        (r.toMonthOffset != null ? ` to month ${r.toMonthOffset + 1}.` : '.'),
    ),
    ...spec.debtPlans.map(
      (d) =>
        `Debt "${d.label}": balance ${fm(d.balance)} at ${(d.aprBp / 100).toFixed(2)}% APR, paying ${fm(d.monthlyPayment)}/month. ` +
        'Payments are additional outflows beyond historical expenses.',
    ),
    `Uncertainty band uses historical expense volatility σ = ${fm(baseline.historyExpenseStdDev)} scaled by √t — a heuristic, not a probability.`,
    'Investment returns, taxes, inflation and exchange rates are not modelled unless entered explicitly above.',
  ];
  if (baseline.baseIncome === 0 && baseline.baseExpenseByCategory.length === 0) {
    assumptions.unshift('Insufficient history: no posted income or expenses were found in the look-back window, so the baseline is flat.');
  }
  return {
    name: spec.name,
    currency: cur,
    rows,
    summary: {
      endLiquid: last.liquid,
      endNetWorth: last.netWorth,
      totalIncome: sum('income'),
      totalExpense,
      totalDebtPayments: sum('debtPayments'),
      totalShocks: sum('shocks'),
      totalOtherFlows: sum('otherFlows'),
      minLiquid: minRow.liquid,
      minLiquidMonth: minRow.month,
      monthsToSavingsTarget,
      emergencyFundCoverageMonths: avgExpense > 0 ? Math.floor((last.liquid * 10) / avgExpense) / 10 : null,
      emergencyFund,
      debtPayoff: debts.map((d) => ({
        label: d.label,
        liabilityId: d.liabilityId ?? null,
        startBalance: d.balance,
        endBalance: d.bal,
        totalInterest: d.interest,
        totalPaid: d.paid,
        payoffMonth: d.payoff,
        paymentTooLow: d.tooLow,
      })),
    },
    sensitivity: {
      incomeMinus10: sens({ incomeFactorBp: -1000, expenseFactorBp: 0 }),
      incomePlus10: sens({ incomeFactorBp: 1000, expenseFactorBp: 0 }),
      expenseMinus10: sens({ incomeFactorBp: 0, expenseFactorBp: -1000 }),
      expensePlus10: sens({ incomeFactorBp: 0, expenseFactorBp: 1000 }),
    },
    assumptions,
    formulas: FORECAST_FORMULAS,
    disclaimer: DISCLAIMER,
  };
}

export interface ScenarioComparison {
  results: ForecastResult[];
  diffs: { name: string; endLiquidDiff: number; endNetWorthDiff: number }[];
}

/** Run several scenarios on one baseline; diffs are relative to the FIRST spec. */
export function compareScenarios(baseline: ForecastBaseline, specs: (ScenarioSpecInput | ScenarioSpec)[]): ScenarioComparison {
  if (specs.length === 0) throw new Error('At least one scenario is required');
  if (specs.length > 8) throw new Error('At most 8 scenarios can be compared at once');
  const results = specs.map((s) => runForecast(baseline, s));
  const base = results[0]!.summary;
  return {
    results,
    diffs: results.map((r) => ({
      name: r.name,
      endLiquidDiff: r.summary.endLiquid - base.endLiquid,
      endNetWorthDiff: r.summary.endNetWorth - base.endNetWorth,
    })),
  };
}
