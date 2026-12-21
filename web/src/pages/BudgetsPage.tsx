import { type FormEvent, useState } from 'react';
import { addMonthsToMonth, monthOf } from '../../../src/core/dates.ts';
import { Money } from '../components/Money.tsx';
import { api, ApiError } from '../lib/api.ts';
import { checkAmount, formatMoney, monthLabel, pct, toDecimalString } from '../lib/format.ts';
import { invalidate, toast, useStore } from '../lib/store.ts';
import type { Account, BudgetStatus } from '../lib/types.ts';
import { useApi } from '../lib/useApi.ts';

interface BudgetsResp {
  month: string;
  budgets: BudgetStatus[];
  categories: { accountId: string; name: string; total: number; count: number }[];
  previous: BudgetStatus[];
}

function StatusText({ s }: { s: BudgetStatus['status'] }) {
  return (
    <span className={`status-glyph ${s === 'over' ? 'neg' : s === 'warning' ? 'goldtext' : 'pos'}`}>
      {s === 'over' ? '▲ Over budget' : s === 'warning' ? '◆ Near limit' : '● On track'}
    </span>
  );
}

export function BudgetsPage() {
  const today = useStore((s) => s.auth.today);
  const [month, setMonth] = useState(monthOf(today));
  const { data } = useApi<BudgetsResp>(`/api/budgets?month=${month}`);
  const { data: acc } = useApi<{ accounts: Account[] }>('/api/accounts');
  const [editing, setEditing] = useState<string | null>(null);
  const expenseCats = (acc?.accounts ?? []).filter((a) => a.type === 'expense' && !a.archived);
  const budgets = data?.budgets ?? [];
  const cur = budgets[0]?.currency ?? expenseCats[0]?.currency ?? 'INR';
  const totalAvail = budgets.reduce((s, b) => s + b.available, 0);
  const totalSpent = budgets.reduce((s, b) => s + b.spent, 0);
  const budgeted = new Set(budgets.map((b) => b.categoryId));
  const unbudgeted = (data?.categories ?? []).filter((c) => !budgeted.has(c.accountId));
  const unbudgetedTotal = unbudgeted.reduce((s, c) => s + c.total, 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Expense Market</span>
          <h1 className="page-title" style={{ marginTop: 10 }}>
            <em>Budgets</em>
          </h1>
          <p className="page-sub">Monthly limits per expense category. Transfers between your own accounts never count as spending.</p>
        </div>
        <div className="row" role="group" aria-label="Month">
          <button type="button" className="btn icon" aria-label="Previous month" onClick={() => setMonth(addMonthsToMonth(month, -1))}>
            ←
          </button>
          <span className="display" style={{ fontSize: 26, minWidth: 130, textAlign: 'center' }} aria-live="polite">
            {monthLabel(month)}
          </span>
          <button type="button" className="btn icon" aria-label="Next month" onClick={() => setMonth(addMonthsToMonth(month, 1))}>
            →
          </button>
        </div>
      </div>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="panel figure">
          <span className="eyebrow plain">Available this month</span>
          <Money minor={totalAvail} currency={cur} className="value" />
        </div>
        <div className="panel figure">
          <span className="eyebrow plain">Spent in budgeted categories</span>
          <Money minor={totalSpent} currency={cur} className="value" />
          <span className="delta faint">{totalAvail > 0 ? `${pct(Math.round((totalSpent * 10000) / totalAvail))} used` : ''}</span>
        </div>
        <div className="panel figure">
          <span className="eyebrow plain">Remaining</span>
          <Money minor={totalAvail - totalSpent} currency={cur} className="value" tone="auto" />
        </div>
        <div className="panel figure">
          <span className="eyebrow plain">Unbudgeted spending</span>
          <Money minor={unbudgetedTotal} currency={cur} className="value" />
          <span className="delta faint">{unbudgeted.length} categories</span>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', alignItems: 'start' }} data-layout="budgets">
        <section className="panel" style={{ padding: 0 }} aria-label="Budget status">
          {budgets.length === 0 && (
            <div className="empty">
              <div className="display">No budgets for {monthLabel(month)}</div>
              Set a monthly limit for a category on the right. Budgets apply from their start month onward.
            </div>
          )}
          {budgets.map((b) => (
            <div key={b.categoryId} className="budget-row" data-testid="budget-row">
              <div className="spread" style={{ alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 500 }}>{b.categoryName}</div>
                  <div className="row wrap" style={{ gap: 8, marginTop: 3 }}>
                    <StatusText s={b.status} />
                    {b.rollover && <span className="tag">rollover</span>}
                    <span className="faint" style={{ fontSize: 11.5 }}>
                      since {monthLabel(b.startMonth)}
                    </span>
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="num" style={{ fontSize: 18 }}>
                    {formatMoney(b.spent, b.currency)} <span className="faint">/ {formatMoney(b.available, b.currency)}</span>
                  </div>
                  <div className={`num ${b.remaining < 0 ? 'neg' : 'faint'}`} style={{ fontSize: 12 }}>
                    {b.remaining < 0 ? `${formatMoney(-b.remaining, b.currency)} over` : `${formatMoney(b.remaining, b.currency)} left`}
                  </div>
                </div>
              </div>
              <div className={`bar ${b.status}`} style={{ marginTop: 10, height: 8 }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((b.ratioBp ?? 0) / 100))} aria-label={`${b.categoryName} budget used`}>
                <i style={{ width: `${Math.min(100, (b.ratioBp ?? 100) / 100)}%` }} />
                <span className="tick" style={{ left: '80%' }} />
              </div>
              <div className="spread" style={{ marginTop: 8 }}>
                <span className="faint num" style={{ fontSize: 12 }}>
                  base {formatMoney(b.base, b.currency, { compactZeros: true })}
                  {b.carry !== 0 && ` ${b.carry > 0 ? '+' : '−'} carried ${formatMoney(Math.abs(b.carry), b.currency, { compactZeros: true })}`} · {pct(b.ratioBp)}
                </span>
                <button type="button" className="btn sm ghost" onClick={() => setEditing(editing === b.categoryId ? null : b.categoryId)}>
                  {editing === b.categoryId ? 'Close' : 'Adjust'}
                </button>
              </div>
              {editing === b.categoryId && <BudgetForm month={month} categories={expenseCats} fixedCategory={b.categoryId} initial={b} onDone={() => setEditing(null)} />}
            </div>
          ))}
        </section>
        <aside className="stack" style={{ gap: 16 }}>
          <div className="panel bracket">
            <div className="eyebrow" style={{ marginBottom: 12 }}>
              Set a budget
            </div>
            <BudgetForm month={month} categories={expenseCats.filter((c) => !budgeted.has(c.id))} />
          </div>
          {unbudgeted.length > 0 && (
            <div className="panel">
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                Unbudgeted this month
              </div>
              <div className="stack" style={{ gap: 6 }}>
                {unbudgeted.map((c) => (
                  <div key={c.accountId} className="spread" style={{ fontSize: 13 }}>
                    <span>
                      {c.name} <span className="faint">· {c.count}</span>
                    </span>
                    <Money minor={c.total} currency={cur} />
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="panel">
            <div className="eyebrow" style={{ marginBottom: 8 }}>
              How it is calculated
            </div>
            <dl className="kv" style={{ gridTemplateColumns: '90px 1fr', fontSize: 12.5 }}>
              <dt>Spent</dt>
              <dd>Σ debits − Σ credits on the category this month. Reversals net out.</dd>
              <dt>Carry</dt>
              <dd>With rollover: last month’s available − spent (can be negative).</dd>
              <dt>Available</dt>
              <dd>Budget amount + carry.</dd>
              <dt>Status</dt>
              <dd>Near limit at ≥ 80% of available; over when spent &gt; available.</dd>
            </dl>
          </div>
        </aside>
      </div>
    </div>
  );
}

function BudgetForm({ month, categories, fixedCategory, initial, onDone }: { month: string; categories: Account[]; fixedCategory?: string; initial?: BudgetStatus; onDone?: () => void }) {
  const [cat, setCat] = useState(fixedCategory ?? '');
  const [amount, setAmount] = useState(initial ? toDecimalString(initial.base, initial.currency) : '');
  const [rollover, setRollover] = useState(initial?.rollover ?? false);
  const [busy, setBusy] = useState(false);
  const catId = fixedCategory ?? (cat || categories[0]?.id || '');
  const currency = categories.find((c) => c.id === catId)?.currency ?? initial?.currency ?? 'INR';
  async function submit(e: FormEvent) {
    e.preventDefault();
    const err = amount.trim() === '0' ? null : checkAmount(amount, currency);
    if (err) return toast({ kind: 'error', title: 'Check the amount', body: err });
    setBusy(true);
    try {
      await api.put('/api/budgets', { categoryId: catId, month, amount: amount.trim(), rollover });
      toast({ kind: 'success', title: 'Budget saved', body: `Applies from ${monthLabel(month)} onward.` });
      invalidate();
      setAmount('');
      onDone?.();
    } catch (e2) {
      toast({ kind: 'error', title: 'Budget not saved', body: e2 instanceof ApiError ? e2.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!fixedCategory || !confirm('Remove this budget for all months? Spending history is unaffected.')) return;
    await api.del(`/api/budgets/${fixedCategory}`);
    invalidate();
    onDone?.();
  }
  if (!fixedCategory && categories.length === 0) return <p className="faint">Every expense category already has a budget.</p>;
  return (
    <form onSubmit={submit} className="stack" style={{ gap: 10, marginTop: fixedCategory ? 12 : 0 }}>
      {!fixedCategory && (
        <label className="field">
          <span>Category</span>
          <select className="input" value={catId} onChange={(e) => setCat(e.target.value)} data-testid="budget-category">
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>Monthly amount ({currency}) from {monthLabel(month)}</span>
        <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" data-testid="budget-amount" />
      </label>
      <label className="check">
        <input type="checkbox" checked={rollover} onChange={(e) => setRollover(e.target.checked)} /> Roll unspent (or overspent) amounts into next month
      </label>
      <div className="row">
        <button type="submit" className="btn primary" disabled={busy} data-testid="budget-save">
          Save budget
        </button>
        {fixedCategory && (
          <button type="button" className="btn ghost" onClick={remove}>
            Remove
          </button>
        )}
      </div>
    </form>
  );
}
