/**
 * Forecast Spire — deterministic, explainable what-if scenarios.
 * Everything here is HYPOTHETICAL: scenarios never create or change ledger entries.
 */
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from 'react';
import { LineChart } from '../components/Charts.tsx';
import { Money } from '../components/Money.tsx';
import { api, ApiError } from '../lib/api.ts';
import { formatMoney, monthLabel, parseAmount, shortMonth, toDecimalString } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { useApi } from '../lib/useApi.ts';
import '../styles/forecasts.css';

// ------------------------------------------------------------------ API shapes

interface Baseline {
  currency: string;
  startMonth: string;
  startLiquid: number;
  startNetWorth: number;
  months: number;
  baseIncome: number;
  baseExpenseByCategory: { id: string; name: string; monthly: number }[];
  historyExpenseStdDev: number;
  liabilities: { id: string; name: string; balance: number }[];
}

interface BaselineInfo {
  baseline: Baseline;
  lookbackMonths: number;
  historyFrom: string;
  historyTo: string;
  history: { month: string; income: number; expense: number; net: number }[];
  dataSufficient: boolean;
}

interface Spec {
  name: string;
  months: number;
  incomeGrowthBpPerYear: number;
  expenseChanges: { categoryId: string | null; changeBp: number; fromMonthOffset: number }[];
  oneTimeShocks: { monthOffset: number; amount: number; label: string }[];
  recurringChanges: { label: string; monthlyAmount: number; fromMonthOffset: number; toMonthOffset?: number | null }[];
  debtPlans: { liabilityId?: string | null; label: string; balance: number; aprBp: number; monthlyPayment: number }[];
  savingsTarget?: { amount: number } | null;
  emergencyFundMonths?: number | null;
}

interface Row {
  month: string;
  income: number;
  expense: number;
  debtPayments: number;
  debtInterest: number;
  shocks: number;
  otherFlows?: number;
  net: number;
  liquid: number;
  netWorth: number;
  lowBand: number;
  highBand: number;
}

interface Result {
  name: string;
  currency: string;
  rows: Row[];
  summary: {
    endLiquid: number;
    endNetWorth: number;
    totalIncome: number;
    totalExpense: number;
    totalDebtPayments: number;
    totalShocks: number;
    minLiquid: number;
    minLiquidMonth: string;
    monthsToSavingsTarget: number | null;
    emergencyFundCoverageMonths: number | null;
    emergencyFund: { targetMonths: number; targetAmount: number; metAtMonth: string | null } | null;
    debtPayoff: { label: string; liabilityId: string | null; startBalance: number; endBalance: number; totalInterest: number; totalPaid: number; payoffMonth: string | null; paymentTooLow: boolean }[];
  };
  sensitivity: { incomeMinus10: number; incomePlus10: number; expenseMinus10: number; expensePlus10: number };
  assumptions: string[];
  formulas: { name: string; expression: string }[];
  disclaimer: string;
}

interface Saved {
  id: string;
  name: string;
  spec: Spec;
  createdAt: string;
  updatedAt: string;
}

// ------------------------------------------------------------------ draft ⇄ spec

let keySeq = 0;
const k = () => `r${++keySeq}`;

interface Draft {
  name: string;
  months: string;
  growth: string;
  expense: { k: string; cat: string; pct: string; from: string }[];
  shocks: { k: string; label: string; amount: string; month: string }[];
  recurring: { k: string; label: string; amount: string; from: string; to: string }[];
  debts: { k: string; liabilityId: string; label: string; balance: string; apr: string; payment: string }[];
  target: string;
  ef: string;
}

const EMPTY: Draft = { name: 'My scenario', months: '12', growth: '', expense: [], shocks: [], recurring: [], debts: [], target: '', ef: '' };

/** Exact percent string → basis points ("15" → 1500, "-2.5" → -250). */
export function pctToBp(s: string, label: string): number {
  const t = s.trim();
  if (!t) return 0;
  const m = /^([+-])?(\d{1,4})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) throw new Error(`${label}: enter a percentage with at most 2 decimals`);
  const bp = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0') || 0);
  return m[1] === '-' ? -bp : bp;
}

function bpToPct(bp: number): string {
  const sign = bp < 0 ? '-' : '';
  const a = Math.abs(bp);
  const frac = a % 100;
  return `${sign}${Math.floor(a / 100)}${frac ? `.${String(frac).padStart(2, '0').replace(/0$/, '')}` : ''}`;
}

function intIn(s: string, label: string, min: number, max: number): number {
  const n = Number(s.trim());
  if (!/^\d+$/.test(s.trim()) || n < min || n > max) throw new Error(`${label}: enter a whole number from ${min} to ${max}`);
  return n;
}

function money(s: string, cur: string, label: string, allowNegative = false): number {
  try {
    const v = parseAmount(s, cur);
    if (!allowNegative && v < 0) throw new Error('must not be negative');
    return v;
  } catch (e) {
    throw new Error(`${label}: ${(e as Error).message}`);
  }
}

function toSpec(d: Draft, cur: string): Spec {
  const months = intIn(d.months, 'Months', 1, 120);
  const name = d.name.trim();
  if (!name) throw new Error('Give the scenario a name');
  const month = (s: string, label: string) => intIn(s, label, 1, 120) - 1;
  return {
    name,
    months,
    incomeGrowthBpPerYear: pctToBp(d.growth, 'Income growth'),
    expenseChanges: d.expense.map((e, i) => ({ categoryId: e.cat || null, changeBp: pctToBp(e.pct, `Expense change ${i + 1}`), fromMonthOffset: month(e.from || '1', `Expense change ${i + 1} start`) })),
    oneTimeShocks: d.shocks.map((s, i) => ({ label: s.label.trim() || `Shock ${i + 1}`, amount: money(s.amount, cur, `Shock ${i + 1}`, true), monthOffset: month(s.month || '1', `Shock ${i + 1} month`) })),
    recurringChanges: d.recurring.map((r, i) => ({
      label: r.label.trim() || `Change ${i + 1}`,
      monthlyAmount: money(r.amount, cur, `Recurring change ${i + 1}`, true),
      fromMonthOffset: month(r.from || '1', `Recurring change ${i + 1} start`),
      toMonthOffset: r.to.trim() ? month(r.to, `Recurring change ${i + 1} end`) : null,
    })),
    debtPlans: d.debts.map((x, i) => ({
      liabilityId: x.liabilityId || null,
      label: x.label.trim() || `Debt ${i + 1}`,
      balance: money(x.balance, cur, `Debt ${i + 1} balance`),
      aprBp: pctToBp(x.apr, `Debt ${i + 1} APR`),
      monthlyPayment: money(x.payment, cur, `Debt ${i + 1} payment`),
    })),
    savingsTarget: d.target.trim() ? { amount: money(d.target, cur, 'Savings target') } : null,
    emergencyFundMonths: d.ef.trim() ? intIn(d.ef, 'Emergency fund months', 1, 36) : null,
  };
}

function fromSpec(s: Spec, cur: string): Draft {
  const dec = (m: number) => toDecimalString(m, cur);
  return {
    name: s.name,
    months: String(s.months),
    growth: s.incomeGrowthBpPerYear ? bpToPct(s.incomeGrowthBpPerYear) : '',
    expense: s.expenseChanges.map((e) => ({ k: k(), cat: e.categoryId ?? '', pct: bpToPct(e.changeBp), from: String(e.fromMonthOffset + 1) })),
    shocks: s.oneTimeShocks.map((x) => ({ k: k(), label: x.label, amount: dec(x.amount), month: String(x.monthOffset + 1) })),
    recurring: s.recurringChanges.map((r) => ({ k: k(), label: r.label, amount: dec(r.monthlyAmount), from: String(r.fromMonthOffset + 1), to: r.toMonthOffset != null ? String(r.toMonthOffset + 1) : '' })),
    debts: s.debtPlans.map((x) => ({ k: k(), liabilityId: x.liabilityId ?? '', label: x.label, balance: dec(x.balance), apr: bpToPct(x.aprBp), payment: dec(x.monthlyPayment) })),
    target: s.savingsTarget ? dec(s.savingsTarget.amount) : '',
    ef: s.emergencyFundMonths ? String(s.emergencyFundMonths) : '',
  };
}

const SERIES_COLORS = ['#A8B5C9', '#E8C176', '#74DCEB', '#B8A3F0', '#8FE0B6'];

// ------------------------------------------------------------------ page

export function ForecastsPage() {
  const [mode, setMode] = useState<'build' | 'compare'>('build');
  const [lookback, setLookback] = useState(6);
  const { data: info } = useApi<BaselineInfo>(`/api/forecast/baseline?lookback=${lookback}&months=12`, [lookback]);
  const { data: savedData, reload: reloadSaved } = useApi<{ scenarios: Saved[] }>('/api/scenarios');
  const saved = savedData?.scenarios ?? [];
  const cur = info?.baseline.currency ?? 'INR';

  return (
    <div className="page forecasts">
      <header className="page-head">
        <div>
          <span className="eyebrow">Forecast Spire</span>
          <h1 className="page-title" style={{ marginTop: 10 }}>
            What <em>if</em>…
          </h1>
          <p className="page-sub">Deterministic projections from your recorded history and explicit assumptions. Every formula is shown; nothing here is a prediction or a guarantee.</p>
        </div>
        <div className="stack" style={{ alignItems: 'flex-end', gap: 10 }}>
          <span className="tag violet" title="Scenarios never create, edit or delete ledger entries">
            ◇ Hypothetical · never recorded in the ledger
          </span>
          <div className="seg" role="tablist" aria-label="Forecast mode">
            <button type="button" role="tab" aria-selected={mode === 'build'} onClick={() => setMode('build')}>
              Scenario builder
            </button>
            <button type="button" role="tab" aria-selected={mode === 'compare'} onClick={() => setMode('compare')} data-testid="compare-tab">
              Compare
            </button>
          </div>
        </div>
      </header>

      <BaselinePanel info={info} lookback={lookback} setLookback={setLookback} />

      {info &&
        (mode === 'build' ? (
          <Builder info={info} lookback={lookback} saved={saved} reloadSaved={reloadSaved} cur={cur} />
        ) : (
          <Compare saved={saved} lookback={lookback} cur={cur} />
        ))}
    </div>
  );
}

function BaselinePanel({ info, lookback, setLookback }: { info: BaselineInfo | null; lookback: number; setLookback: (n: number) => void }) {
  const [open, setOpen] = useState(false);
  if (!info) return <div className="panel faint">Reading your recorded history…</div>;
  const b = info.baseline;
  const totalExpense = b.baseExpenseByCategory.reduce((s, c) => s + c.monthly, 0);
  const cats = [...b.baseExpenseByCategory].sort((x, y) => y.monthly - x.monthly);
  return (
    <section className="panel fc-baseline" aria-labelledby="baseline-h">
      <div className="spread wrap-gap">
        <span className="eyebrow" id="baseline-h">
          Baseline · averages of {info.lookbackMonths} complete months ({monthLabel(info.historyFrom)} – {monthLabel(info.historyTo)})
        </span>
        <label className="row" style={{ gap: 8 }}>
          <span className="hint">Lookback</span>
          <select className="input" style={{ width: 'auto', height: 30 }} value={lookback} onChange={(e) => setLookback(Number(e.target.value))}>
            {[3, 6, 12, 24].map((n) => (
              <option key={n} value={n}>
                {n} months
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="fc-figures">
        <div className="figure">
          <span className="eyebrow plain">Starting liquid</span>
          <Money minor={b.startLiquid} currency={b.currency} className="value" />
        </div>
        <div className="figure">
          <span className="eyebrow plain">Avg income / month</span>
          <Money minor={b.baseIncome} currency={b.currency} className="value" />
        </div>
        <div className="figure">
          <span className="eyebrow plain">Avg spending / month</span>
          <Money minor={totalExpense} currency={b.currency} className="value" />
        </div>
        <div className="figure">
          <span className="eyebrow plain">Spending σ (monthly)</span>
          <Money minor={b.historyExpenseStdDev} currency={b.currency} className="value" />
        </div>
        <div className="figure">
          <span className="eyebrow plain">Projection starts</span>
          <span className="value">{monthLabel(b.startMonth)}</span>
        </div>
      </div>
      {!info.dataSufficient && (
        <div className="notice coral" role="note" style={{ marginTop: 14 }}>
          <span aria-hidden="true">!</span>
          <span>Insufficient recorded history for a meaningful baseline. Projections below use whatever data exists — record or import a few months first. MIDAS never invents history.</span>
        </div>
      )}
      <button type="button" className="btn sm ghost" style={{ marginTop: 10, paddingLeft: 0 }} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '− Hide' : '+ Show'} average spending by category ({cats.length})
      </button>
      {open && (
        <div className="fc-cats">
          {cats.map((c) => (
            <div key={c.id} className="spread">
              <span>{c.name}</span>
              <Money minor={c.monthly} currency={b.currency} />
            </div>
          ))}
          {cats.length === 0 && <span className="faint">No spending recorded in the lookback window.</span>}
        </div>
      )}
    </section>
  );
}

function presetsFor(b: Baseline, cur: string): { id: string; label: string; draft: () => Draft }[] {
  const rent = b.baseExpenseByCategory.find((c) => /rent/i.test(c.name));
  const dec = (m: number) => toDecimalString(m, cur);
  return [
    {
      id: 'rent',
      label: rent ? 'Rent +15%' : 'All spending +15%',
      draft: () => ({ ...EMPTY, name: rent ? 'Rent +15%' : 'Spending +15%', expense: [{ k: k(), cat: rent?.id ?? '', pct: '15', from: '1' }], ef: '6' }),
    },
    {
      id: 'income-loss',
      label: 'Lose income for 3 months',
      draft: () => ({ ...EMPTY, name: 'Income pause · 3 months', recurring: [{ k: k(), label: 'Income pause', amount: dec(-b.baseIncome), from: '1', to: '3' }], ef: '6' }),
    },
    {
      id: 'debt',
      label: 'Aggressive debt payoff',
      draft: () => ({
        ...EMPTY,
        name: 'Aggressive debt payoff',
        debts: b.liabilities
          .filter((l) => l.balance > 0)
          .map((l) => ({ k: k(), liabilityId: l.id, label: l.name, balance: dec(l.balance), apr: '9', payment: dec(Math.max(Math.ceil(l.balance / 12), 100)) })),
      }),
    },
    {
      id: 'raise',
      label: '8% raise + trip',
      draft: () => ({ ...EMPTY, name: '8% raise, one big trip', growth: '8', shocks: [{ k: k(), label: 'Trip', amount: dec(-Math.round(b.baseIncome / 2)), month: '5' }], target: dec(b.startLiquid + b.baseIncome * 3) }),
    },
  ];
}

function Builder({ info, lookback, saved, reloadSaved, cur }: { info: BaselineInfo; lookback: number; saved: Saved[]; reloadSaved: () => void; cur: string }) {
  const b = info.baseline;
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const presets = useMemo(() => presetsFor(b, cur), [b, cur]);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  function specOrError(): Spec | null {
    try {
      setErr(null);
      return toSpec(draft, cur);
    } catch (e) {
      setErr((e as Error).message);
      return null;
    }
  }

  async function run(e?: FormEvent) {
    e?.preventDefault();
    const spec = specOrError();
    if (!spec) return;
    setBusy(true);
    try {
      const r = await api.post<{ result: Result }>('/api/scenarios/run', { spec, lookback });
      setResult(r.result);
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Could not run the scenario');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const spec = specOrError();
    if (!spec) return;
    try {
      if (editingId) await api.put(`/api/scenarios/${editingId}`, spec);
      else {
        const r = await api.post<{ scenario: Saved }>('/api/scenarios', spec);
        setEditingId(r.scenario.id);
      }
      toast({ kind: 'success', title: 'Scenario saved', body: 'Saved as a hypothetical plan. Your ledger is unchanged.' });
      reloadSaved();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not save');
    }
  }

  async function remove(s: Saved) {
    if (!confirm(`Delete scenario "${s.name}"? This does not affect your ledger.`)) return;
    try {
      await api.del(`/api/scenarios/${s.id}`);
      if (editingId === s.id) setEditingId(null);
      reloadSaved();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not delete', body: (e as Error).message });
    }
  }

  // run once on mount so the page opens with a baseline projection
  // biome-ignore lint/correctness/useExhaustiveDependencies: initial run only
  useEffect(() => {
    run();
  }, [lookback]);

  const cats = b.baseExpenseByCategory;
  return (
    <div className="fc-layout">
      <form className="panel bracket fc-builder" onSubmit={run} aria-labelledby="builder-h" noValidate>
        <div className="panel-head">
          <span className="eyebrow" id="builder-h">
            Assumptions
          </span>
          {editingId && <span className="tag">editing saved</span>}
        </div>
        <fieldset className="fc-presets">
          <legend className="sr-only">Presets</legend>
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              className="btn sm"
              onClick={() => {
                setDraft(p.draft());
                setEditingId(null);
              }}
            >
              {p.label}
            </button>
          ))}
          <button
            type="button"
            className="btn sm ghost"
            onClick={() => {
              setDraft({ ...EMPTY, name: 'Baseline' });
              setEditingId(null);
            }}
          >
            Reset
          </button>
        </fieldset>

        <div className="grid" style={{ gridTemplateColumns: '1fr 96px', gap: 10 }}>
          <label className="field">
            <span>Scenario name</span>
            <input className="input" value={draft.name} maxLength={80} onChange={(e) => set('name', e.target.value)} data-testid="scenario-name" />
          </label>
          <label className="field">
            <span>Months</span>
            <input className="input num" inputMode="numeric" value={draft.months} onChange={(e) => set('months', e.target.value)} data-testid="scenario-months" />
          </label>
        </div>
        <div className="grid g2" style={{ gap: 10 }}>
          <label className="field">
            <span>Income growth % / year</span>
            <input className="input num" inputMode="decimal" placeholder="0" value={draft.growth} onChange={(e) => set('growth', e.target.value)} />
            <span className="hint">Applied as a step each 12 months.</span>
          </label>
          <label className="field">
            <span>Emergency fund (months)</span>
            <input className="input num" inputMode="numeric" placeholder="e.g. 6" value={draft.ef} onChange={(e) => set('ef', e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>Savings target · liquid balance ({cur})</span>
          <input className="input num" inputMode="decimal" placeholder="optional" value={draft.target} onChange={(e) => set('target', e.target.value)} />
        </label>

        <Section
          title="Spending changes"
          onAdd={() => set('expense', [...draft.expense, { k: k(), cat: '', pct: '', from: '1' }])}
          addLabel="Add spending change"
          empty={draft.expense.length === 0}
        >
          {draft.expense.map((x, i) => (
            <div className="fc-line" key={x.k}>
              <label className="field">
                <span>Category</span>
                <select className="input" value={x.cat} onChange={(e) => set('expense', draft.expense.map((y, j) => (j === i ? { ...y, cat: e.target.value } : y)))}>
                  <option value="">All categories</option>
                  {cats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field narrow">
                <span>Change %</span>
                <input className="input num" inputMode="decimal" value={x.pct} placeholder="+15" onChange={(e) => set('expense', draft.expense.map((y, j) => (j === i ? { ...y, pct: e.target.value } : y)))} />
              </label>
              <label className="field narrow">
                <span>From month</span>
                <input className="input num" inputMode="numeric" value={x.from} onChange={(e) => set('expense', draft.expense.map((y, j) => (j === i ? { ...y, from: e.target.value } : y)))} />
              </label>
              <RemoveBtn label={`Remove spending change ${i + 1}`} onClick={() => set('expense', draft.expense.filter((_, j) => j !== i))} />
            </div>
          ))}
        </Section>

        <Section title="One-time events" onAdd={() => set('shocks', [...draft.shocks, { k: k(), label: '', amount: '', month: '1' }])} addLabel="Add one-time event" empty={draft.shocks.length === 0} hint="Negative = outflow, positive = inflow.">
          {draft.shocks.map((x, i) => (
            <div className="fc-line" key={x.k}>
              <label className="field">
                <span>Label</span>
                <input className="input" value={x.label} maxLength={80} placeholder="e.g. Laptop" onChange={(e) => set('shocks', draft.shocks.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
              </label>
              <label className="field narrow">
                <span>Amount</span>
                <input className="input num" inputMode="decimal" value={x.amount} placeholder="-50000" onChange={(e) => set('shocks', draft.shocks.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} />
              </label>
              <label className="field narrow">
                <span>Month</span>
                <input className="input num" inputMode="numeric" value={x.month} onChange={(e) => set('shocks', draft.shocks.map((y, j) => (j === i ? { ...y, month: e.target.value } : y)))} />
              </label>
              <RemoveBtn label={`Remove one-time event ${i + 1}`} onClick={() => set('shocks', draft.shocks.filter((_, j) => j !== i))} />
            </div>
          ))}
        </Section>

        <Section title="Recurring changes" onAdd={() => set('recurring', [...draft.recurring, { k: k(), label: '', amount: '', from: '1', to: '' }])} addLabel="Add recurring change" empty={draft.recurring.length === 0} hint="Monthly amount; negative = extra outflow. Leave “to” empty for no end.">
          {draft.recurring.map((x, i) => (
            <div className="fc-line four" key={x.k}>
              <label className="field">
                <span>Label</span>
                <input className="input" value={x.label} maxLength={80} onChange={(e) => set('recurring', draft.recurring.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
              </label>
              <label className="field narrow">
                <span>Per month</span>
                <input className="input num" inputMode="decimal" value={x.amount} onChange={(e) => set('recurring', draft.recurring.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} />
              </label>
              <label className="field tiny">
                <span>From</span>
                <input className="input num" inputMode="numeric" value={x.from} onChange={(e) => set('recurring', draft.recurring.map((y, j) => (j === i ? { ...y, from: e.target.value } : y)))} />
              </label>
              <label className="field tiny">
                <span>To</span>
                <input className="input num" inputMode="numeric" value={x.to} onChange={(e) => set('recurring', draft.recurring.map((y, j) => (j === i ? { ...y, to: e.target.value } : y)))} />
              </label>
              <RemoveBtn label={`Remove recurring change ${i + 1}`} onClick={() => set('recurring', draft.recurring.filter((_, j) => j !== i))} />
            </div>
          ))}
        </Section>

        <Section
          title="Debt plans"
          onAdd={() => {
            const l = b.liabilities.find((x) => !draft.debts.some((d) => d.liabilityId === x.id));
            set('debts', [...draft.debts, { k: k(), liabilityId: l?.id ?? '', label: l?.name ?? 'Debt', balance: l ? toDecimalString(l.balance, cur) : '', apr: '', payment: '' }]);
          }}
          addLabel="Add debt plan"
          empty={draft.debts.length === 0}
          hint={b.liabilities.length ? 'Balances prefilled from your recorded liabilities. APR is your assumption.' : 'No liabilities recorded; you can still model a hypothetical loan.'}
        >
          {draft.debts.map((x, i) => (
            <div className="fc-line four" key={x.k}>
              <label className="field">
                <span>Debt</span>
                <input className="input" value={x.label} maxLength={80} onChange={(e) => set('debts', draft.debts.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
              </label>
              <label className="field narrow">
                <span>Balance</span>
                <input className="input num" inputMode="decimal" value={x.balance} onChange={(e) => set('debts', draft.debts.map((y, j) => (j === i ? { ...y, balance: e.target.value } : y)))} />
              </label>
              <label className="field tiny">
                <span>APR %</span>
                <input className="input num" inputMode="decimal" value={x.apr} onChange={(e) => set('debts', draft.debts.map((y, j) => (j === i ? { ...y, apr: e.target.value } : y)))} />
              </label>
              <label className="field narrow">
                <span>Payment / mo</span>
                <input className="input num" inputMode="decimal" value={x.payment} onChange={(e) => set('debts', draft.debts.map((y, j) => (j === i ? { ...y, payment: e.target.value } : y)))} />
              </label>
              <RemoveBtn label={`Remove debt plan ${i + 1}`} onClick={() => set('debts', draft.debts.filter((_, j) => j !== i))} />
            </div>
          ))}
        </Section>

        {err && (
          <div className="notice coral" role="alert">
            <span aria-hidden="true">!</span>
            <span>{err}</span>
          </div>
        )}
        <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={save} data-testid="scenario-save">
            {editingId ? 'Update saved' : 'Save scenario'}
          </button>
          <button type="submit" className="btn primary" disabled={busy} data-testid="scenario-run">
            {busy ? 'Projecting…' : 'Run projection'}
          </button>
        </div>

        <div className="divider" />
        <div className="eyebrow" style={{ marginBottom: 8 }}>
          Saved scenarios
        </div>
        {saved.length === 0 && <p className="faint" style={{ margin: 0, fontSize: 13 }}>None yet. Saved scenarios can be compared side by side.</p>}
        <ul className="fc-saved">
          {saved.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="fc-saved-name"
                onClick={() => {
                  setDraft(fromSpec(s.spec, cur));
                  setEditingId(s.id);
                }}
              >
                {s.name}
                <span className="faint"> · {s.spec.months} mo</span>
              </button>
              <a className="btn sm ghost" href={`/api/scenarios/${s.id}/export.csv`} download>
                CSV
              </a>
              <button type="button" className="btn sm ghost icon" aria-label={`Delete scenario ${s.name}`} onClick={() => remove(s)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      </form>

      <div className="fc-results">{result ? <ResultView r={result} /> : <div className="panel faint">Run a projection to see the result.</div>}</div>
    </div>
  );
}

function Section({ title, onAdd, addLabel, empty, hint, children }: { title: string; onAdd: () => void; addLabel: string; empty: boolean; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="fc-section">
      <legend className="spread">
        <span>{title}</span>
      </legend>
      {children}
      {hint && !empty && <span className="hint">{hint}</span>}
      <button type="button" className="btn sm ghost fc-add" onClick={onAdd}>
        + {addLabel}
      </button>
    </fieldset>
  );
}

function RemoveBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="btn sm ghost icon fc-remove" aria-label={label} onClick={onClick}>
      ×
    </button>
  );
}

function ResultView({ r }: { r: Result }) {
  const cur = r.currency;
  const s = r.summary;
  const labels = r.rows.map((x) => shortMonth(x.month));
  const sens: [string, number][] = [
    ['Income −10%', r.sensitivity.incomeMinus10],
    ['Income +10%', r.sensitivity.incomePlus10],
    ['Spending −10%', r.sensitivity.expenseMinus10],
    ['Spending +10%', r.sensitivity.expensePlus10],
  ];
  return (
    <div className="stack" style={{ gap: 16 }} data-testid="scenario-result">
      <section className="panel" aria-labelledby="res-h">
        <div className="spread wrap-gap" style={{ marginBottom: 6 }}>
          <div>
            <span className="eyebrow" id="res-h">
              Projection · {r.name}
            </span>
            <h2 className="display fc-res-title">
              {r.rows.length} months to {r.rows.length ? monthLabel(r.rows[r.rows.length - 1]!.month) : '—'}
            </h2>
          </div>
          <span className="tag violet">Hypothetical</span>
        </div>
        <div className="fc-figures">
          <div className="figure">
            <span className="eyebrow plain">End liquid</span>
            <Money minor={s.endLiquid} currency={cur} className={`value ${s.endLiquid < 0 ? 'neg' : ''}`} />
          </div>
          <div className="figure">
            <span className="eyebrow plain">End net worth</span>
            <Money minor={s.endNetWorth} currency={cur} className="value" />
          </div>
          <div className="figure">
            <span className="eyebrow plain">Lowest liquid</span>
            <Money minor={s.minLiquid} currency={cur} className={`value ${s.minLiquid < 0 ? 'neg' : ''}`} />
            <span className="hint">{s.minLiquidMonth ? monthLabel(s.minLiquidMonth) : '—'}</span>
          </div>
          <div className="figure">
            <span className="eyebrow plain">Emergency cover</span>
            <span className="value num">{s.emergencyFundCoverageMonths === null ? '—' : `${s.emergencyFundCoverageMonths} mo`}</span>
            <span className="hint">end liquid ÷ avg spending</span>
          </div>
          {s.monthsToSavingsTarget !== null || r.rows.length === 0 ? (
            <div className="figure">
              <span className="eyebrow plain">Savings target</span>
              <span className="value num">{s.monthsToSavingsTarget === null ? 'not reached' : s.monthsToSavingsTarget === 0 ? 'already met' : `in ${s.monthsToSavingsTarget} mo`}</span>
            </div>
          ) : null}
          {s.emergencyFund && (
            <div className="figure">
              <span className="eyebrow plain">{s.emergencyFund.targetMonths}-month fund</span>
              <span className="value num">{s.emergencyFund.metAtMonth ? monthLabel(s.emergencyFund.metAtMonth) : 'not met'}</span>
              <span className="hint">target {formatMoney(s.emergencyFund.targetAmount, cur)}</span>
            </div>
          )}
        </div>
        <div style={{ marginTop: 18 }}>
          <LineChart
            title={`Projected liquid balance and net worth — ${r.name}`}
            description="Liquid balance with a ±1σ·√t heuristic band, and net worth, by month."
            labels={labels}
            currency={cur}
            zeroLine={r.rows.some((x) => x.lowBand < 0)}
            band={{ low: r.rows.map((x) => x.lowBand), high: r.rows.map((x) => x.highBand), color: '#B8A3F0' }}
            series={[
              { name: 'Liquid balance', color: '#E8C176', values: r.rows.map((x) => x.liquid), area: true },
              { name: 'Net worth', color: '#74DCEB', values: r.rows.map((x) => x.netWorth), dashed: true },
            ]}
            height={250}
          />
          <p className="hint" style={{ margin: '6px 0 0' }}>
            Shaded band: ±1σ·√t of historical monthly spending — a heuristic spread, not a probability.
          </p>
        </div>
      </section>

      <div className="grid g2" style={{ alignItems: 'start' }}>
        <section className="panel" aria-labelledby="sens-h">
          <span className="eyebrow" id="sens-h">
            Sensitivity · end liquid
          </span>
          <table className="ledger" style={{ marginTop: 10 }}>
            <thead>
              <tr>
                <th>If…</th>
                <th className="amt">End liquid</th>
                <th className="amt">vs. scenario</th>
              </tr>
            </thead>
            <tbody>
              {sens.map(([k, v]) => (
                <tr key={k}>
                  <td>{k}</td>
                  <td className="amt">{formatMoney(v, cur)}</td>
                  <td className={`amt ${v - s.endLiquid >= 0 ? 'pos' : 'neg'}`}>{formatMoney(v - s.endLiquid, cur, { signed: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="panel" aria-labelledby="flow-h">
          <span className="eyebrow" id="flow-h">
            Totals over the period
          </span>
          <dl className="kv" style={{ marginTop: 12, gridTemplateColumns: '1fr auto' }}>
            <dt>Income</dt>
            <dd className="num pos">{formatMoney(s.totalIncome, cur)}</dd>
            <dt>Spending</dt>
            <dd className="num">{formatMoney(s.totalExpense, cur)}</dd>
            <dt>Debt payments</dt>
            <dd className="num">{formatMoney(s.totalDebtPayments, cur)}</dd>
            <dt>One-time events</dt>
            <dd className="num">{formatMoney(s.totalShocks, cur, { signed: true })}</dd>
            {typeof (s as { totalOtherFlows?: number }).totalOtherFlows === 'number' && (
              <>
                <dt title="Regular moves into investments and loan principal: they reduce cash without being spending">Other cash movements</dt>
                <dd className="num">{formatMoney((s as { totalOtherFlows?: number }).totalOtherFlows ?? 0, cur, { signed: true })}</dd>
              </>
            )}
          </dl>
        </section>
      </div>

      {s.debtPayoff.length > 0 && (
        <section className="panel" aria-labelledby="debt-h">
          <span className="eyebrow" id="debt-h">
            Debt payoff
          </span>
          <div className="table-wrap">
            <table className="ledger" style={{ marginTop: 10 }}>
              <thead>
                <tr>
                  <th>Debt</th>
                  <th className="amt">Start</th>
                  <th className="amt">End</th>
                  <th className="amt">Interest</th>
                  <th>Paid off</th>
                </tr>
              </thead>
              <tbody>
                {s.debtPayoff.map((d) => (
                  <tr key={d.label}>
                    <td>{d.label}</td>
                    <td className="amt">{formatMoney(d.startBalance, cur)}</td>
                    <td className="amt">{formatMoney(d.endBalance, cur)}</td>
                    <td className="amt">{formatMoney(d.totalInterest, cur)}</td>
                    <td>{d.paymentTooLow ? <span className="tag coral">! payment ≤ interest</span> : d.payoffMonth ? monthLabel(d.payoffMonth) : <span className="faint">beyond horizon</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="panel" aria-labelledby="asm-h">
        <span className="eyebrow" id="asm-h">
          Assumptions
        </span>
        <ol className="fc-assumptions">
          {r.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ol>
        <details className="fc-formulas">
          <summary>Formulas ({r.formulas.length})</summary>
          <dl>
            {r.formulas.map((f) => (
              <div key={f.name}>
                <dt>{f.name}</dt>
                <dd className="mono">{f.expression}</dd>
              </div>
            ))}
          </dl>
        </details>
        <p className="hint" style={{ marginBottom: 0 }}>
          {r.disclaimer}
        </p>
      </section>

      <details className="panel fc-rows">
        <summary className="eyebrow">Month-by-month table</summary>
        <div className="table-wrap" style={{ marginTop: 10 }}>
          <table className="ledger">
            <thead>
              <tr>
                <th>Month</th>
                <th className="amt">Income</th>
                <th className="amt">Spending</th>
                <th className="amt">Debt</th>
                <th className="amt">Events</th>
                <th className="amt" title="Transfers to investments, loan principal">Other</th>
                <th className="amt">Net</th>
                <th className="amt">Liquid</th>
              </tr>
            </thead>
            <tbody>
              {r.rows.map((x) => (
                <tr key={x.month}>
                  <td>{monthLabel(x.month)}</td>
                  <td className="amt">{formatMoney(x.income, cur)}</td>
                  <td className="amt">{formatMoney(x.expense, cur)}</td>
                  <td className="amt">{formatMoney(x.debtPayments, cur)}</td>
                  <td className="amt">{x.shocks ? formatMoney(x.shocks, cur, { signed: true }) : '—'}</td>
                  <td className="amt">{x.otherFlows ? formatMoney(x.otherFlows, cur, { signed: true }) : '—'}</td>
                  <td className={`amt ${x.net < 0 ? 'neg' : ''}`}>{formatMoney(x.net, cur, { signed: true })}</td>
                  <td className="amt">{formatMoney(x.liquid, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function Compare({ saved, lookback, cur }: { saved: Saved[]; lookback: number; cur: string }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [months, setMonths] = useState('12');
  const [res, setRes] = useState<{ results: Result[]; diffs: { name: string; endLiquidDiff: number; endNetWorthDiff: number }[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setErr(null);
    let m: number;
    try {
      m = intIn(months, 'Months', 1, 120);
    } catch (e) {
      return setErr((e as Error).message);
    }
    const specs = [{ ...toSpec({ ...EMPTY, name: 'Baseline', months: String(m) }, cur) }, ...saved.filter((s) => picked.includes(s.id)).map((s) => ({ ...s.spec, months: m }))];
    setBusy(true);
    try {
      setRes(await api.post('/api/scenarios/compare', { specs, lookback }));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not compare');
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 4 ? p : [...p, id]));
  const labels = res?.results[0]?.rows.map((r) => shortMonth(r.month)) ?? [];

  return (
    <div className="fc-layout">
      <section className="panel bracket fc-builder" aria-labelledby="cmp-h">
        <span className="eyebrow" id="cmp-h">
          Compare scenarios
        </span>
        <p className="muted" style={{ fontSize: 13 }}>
          The baseline (no changes) is always included. Pick up to four saved scenarios; all run over the same horizon.
        </p>
        {saved.length === 0 && <div className="notice cyan">Save a scenario in the builder first.</div>}
        <div className="stack" style={{ gap: 6 }}>
          {saved.map((s) => (
            <label key={s.id} className="check">
              <input type="checkbox" checked={picked.includes(s.id)} disabled={!picked.includes(s.id) && picked.length >= 4} onChange={() => toggle(s.id)} />
              {s.name}
            </label>
          ))}
        </div>
        <label className="field" style={{ marginTop: 14, maxWidth: 140 }}>
          <span>Horizon (months)</span>
          <input className="input num" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
        </label>
        {err && (
          <div className="notice coral" role="alert" style={{ marginTop: 12 }}>
            {err}
          </div>
        )}
        <div className="row" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
          <button type="button" className="btn primary" onClick={run} disabled={busy} data-testid="compare-run">
            {busy ? 'Comparing…' : `Compare ${picked.length + 1}`}
          </button>
        </div>
      </section>
      <div className="fc-results">
        {!res ? (
          <div className="panel faint">Choose scenarios and run a comparison.</div>
        ) : (
          <div className="stack" style={{ gap: 16 }} data-testid="compare-result">
            <section className="panel">
              <div className="spread" style={{ marginBottom: 10 }}>
                <span className="eyebrow">Liquid balance · side by side</span>
                <span className="tag violet">Hypothetical</span>
              </div>
              <LineChart
                title="Projected liquid balance per scenario"
                labels={labels}
                currency={cur}
                zeroLine={res.results.some((r) => r.rows.some((x) => x.liquid < 0))}
                series={res.results.map((r, i) => ({ name: r.name, color: SERIES_COLORS[i % SERIES_COLORS.length]!, values: r.rows.map((x) => x.liquid), dashed: i === 0 }))}
                height={260}
              />
            </section>
            <section className="panel">
              <span className="eyebrow">Difference from baseline</span>
              <div className="table-wrap">
                <table className="ledger" style={{ marginTop: 10 }}>
                  <thead>
                    <tr>
                      <th>Scenario</th>
                      <th className="amt">End liquid</th>
                      <th className="amt">Δ liquid</th>
                      <th className="amt">End net worth</th>
                      <th className="amt">Δ net worth</th>
                    </tr>
                  </thead>
                  <tbody>
                    {res.results.map((r, i) => {
                      const d = res.diffs[i];
                      return (
                        // biome-ignore lint/suspicious/noArrayIndexKey: result order is the identity
                        <tr key={i}>
                          <td>
                            <span className="fc-swatch" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} aria-hidden="true" />
                            {r.name}
                          </td>
                          <td className="amt">{formatMoney(r.summary.endLiquid, cur)}</td>
                          <td className={`amt ${(d?.endLiquidDiff ?? 0) < 0 ? 'neg' : (d?.endLiquidDiff ?? 0) > 0 ? 'pos' : ''}`}>{i === 0 ? '—' : formatMoney(d?.endLiquidDiff ?? 0, cur, { signed: true })}</td>
                          <td className="amt">{formatMoney(r.summary.endNetWorth, cur)}</td>
                          <td className={`amt ${(d?.endNetWorthDiff ?? 0) < 0 ? 'neg' : (d?.endNetWorthDiff ?? 0) > 0 ? 'pos' : ''}`}>{i === 0 ? '—' : formatMoney(d?.endNetWorthDiff ?? 0, cur, { signed: true })}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="hint" style={{ marginBottom: 0 }}>
                {res.results[0]?.disclaimer}
              </p>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
