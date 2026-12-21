/**
 * Transaction composer. The flow is deliberately truthful:
 *   1. a courier appears and WAITS at the origin building (pending)
 *   2. the request is sent with an idempotency key (retries and double-clicks post once)
 *   3. only after the server commits do we show success and let the courier travel
 *   4. on failure the courier shows "!" and goes home; nothing is reported as recorded
 */
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { journeyForEvent } from '../../../src/core/city.ts';
import { dispatchPending, markSeen } from '../city/bus.ts';
import { ApiError, newRequestKey, postWithRetry } from '../lib/api.ts';
import { checkAmount, formatMoney, parseAmount } from '../lib/format.ts';
import { invalidate, openEntry, toast, useStore } from '../lib/store.ts';
import type { Account, OpResponse } from '../lib/types.ts';
import { useApi } from '../lib/useApi.ts';

type OpType = 'expense' | 'income' | 'transfer' | 'borrow' | 'repayment';

const TYPES: { id: OpType; label: string }[] = [
  { id: 'expense', label: 'Expense' },
  { id: 'income', label: 'Income' },
  { id: 'transfer', label: 'Transfer' },
  { id: 'repayment', label: 'Repay' },
  { id: 'borrow', label: 'Borrow' },
];

export function Composer({ compact = false, initialType, onDone }: { compact?: boolean; initialType?: string; onDone?: () => void }) {
  const today = useStore((s) => s.auth.today);
  const { data } = useApi<{ accounts: Account[] }>('/api/accounts');
  const accounts = (data?.accounts ?? []).filter((a) => !a.archived);
  const [type, setType] = useState<OpType>((TYPES.find((t) => t.id === initialType)?.id ?? 'expense') as OpType);
  const [amount, setAmount] = useState('');
  const [interest, setInterest] = useState('');
  const [desc, setDesc] = useState('');
  const [date, setDate] = useState(today);
  const [acc, setAcc] = useState('');
  const [counter, setCounter] = useState('');
  const [interestCat, setInterestCat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    if (today && !date) setDate(today);
  }, [today, date]);

  const rank = (a: Account) => ['bank', 'wallet', 'cash', 'credit_card', 'savings'].indexOf(a.subtype) + 1 || 9;
  const money = accounts.filter((a) => a.type === 'asset' || a.type === 'liability').sort((x, y) => rank(x) - rank(y));
  const assets = accounts.filter((a) => a.type === 'asset');
  const liabilities = accounts.filter((a) => a.type === 'liability');
  const incomeCats = accounts.filter((a) => a.type === 'income');
  const expenseCats = accounts.filter((a) => a.type === 'expense');

  const sourceList = type === 'borrow' ? liabilities : type === 'repayment' ? assets : type === 'income' ? money : money;
  const counterList = type === 'expense' ? expenseCats : type === 'income' ? incomeCats : type === 'transfer' ? money.filter((a) => a.id !== acc) : type === 'repayment' ? liabilities : assets;

  // keep selections valid when the type changes
  useEffect(() => {
    if (!sourceList.find((a) => a.id === acc)) setAcc(sourceList[0]?.id ?? '');
    if (!counterList.find((a) => a.id === counter)) setCounter(counterList.find((a) => a.id !== acc)?.id ?? '');
    if (!expenseCats.find((a) => a.id === interestCat)) setInterestCat(expenseCats.find((c) => /interest/i.test(c.name))?.id ?? expenseCats[0]?.id ?? '');
  });

  // a new attempt gets a new idempotency key whenever the payload changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on payload change
  useEffect(() => {
    keyRef.current = null;
  }, [type, amount, desc, date, acc, counter, interest, interestCat]);

  const currency = accounts.find((a) => a.id === acc)?.currency ?? 'INR';
  const amountErr = checkAmount(amount, currency);
  const descErr = desc.trim() ? null : 'Add a short description';
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (busy || amountErr || descErr || !acc || !counter) return;
    setBusy(true);
    setError(null);
    const key = (keyRef.current ??= newRequestKey('op'));
    let body: Record<string, unknown>;
    let from: Account;
    let to: Account;
    const a = byId.get(acc)!;
    const c = byId.get(counter)!;
    switch (type) {
      case 'expense':
        body = { type, accountId: acc, categoryId: counter };
        from = a;
        to = c;
        break;
      case 'income':
        body = { type, accountId: acc, categoryId: counter };
        from = c;
        to = a;
        break;
      case 'transfer':
        body = { type, fromAccountId: acc, toAccountId: counter };
        from = a;
        to = c;
        break;
      case 'borrow':
        body = { type, liabilityId: acc, accountId: counter };
        from = a;
        to = c;
        break;
      case 'repayment':
        body = { type, liabilityId: counter, accountId: acc, interest: interest.trim() || null, interestCategoryId: interest.trim() ? interestCat : null };
        from = a;
        to = c;
        break;
    }
    body = { ...body, amount: amount.trim(), date, description: desc.trim() };
    const shown = formatMoney(parseAmount(amount, currency), currency);
    const courier = dispatchPending(type, from, to, shown);
    try {
      const r = await postWithRetry<OpResponse>('/api/operations', body, key);
      markSeen(r.event?.id);
      courier.confirm({ label: r.replayed ? 'Already recorded' : r.event ? (journeyForEvent(r.event)?.label ?? 'Recorded') : 'Recorded', eventId: r.event?.id ?? null, entryId: r.entry.id, description: r.entry.description });
      toast({
        kind: 'success',
        title: r.replayed ? 'Already recorded — no duplicate created' : `${type[0]!.toUpperCase()}${type.slice(1)} recorded in the ledger`,
        body: `${r.entry.description} · ${formatMoney(r.entry.gross, r.entry.currency)} · entry #${r.entry.seq}`,
        action: { label: 'View journal entry', run: () => openEntry(r.entry.id) },
      });
      setAmount('');
      setDesc('');
      setInterest('');
      setTouched(false);
      keyRef.current = null;
      invalidate();
      onDone?.();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unexpected error';
      courier.fail(msg);
      setError(msg);
      toast({ kind: 'error', title: 'Not recorded', body: `${msg} Nothing was posted to the ledger.` });
    } finally {
      setBusy(false);
    }
  }

  const label = (t: OpType) =>
    ({
      expense: ['Paid from', 'Category'],
      income: ['Received into', 'Income category'],
      transfer: ['From account', 'To account'],
      borrow: ['Liability', 'Received into'],
      repayment: ['Paid from', 'Liability'],
    })[t];
  const [l1, l2] = label(type);

  if (data && accounts.length === 0) {
    return <p className="muted">Create an account first (Ledger → Accounts) to start recording.</p>;
  }

  return (
    <form onSubmit={submit} className="stack" style={{ gap: compact ? 10 : 14 }} aria-label="Record a transaction" noValidate>
      <div className="seg" role="tablist" aria-label="Operation type" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
        {TYPES.filter((t) => !compact || ['expense', 'income', 'transfer'].includes(t.id)).map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={type === t.id} onClick={() => setType(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Amount ({currency})</span>
        <input
          className="input amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={touched && !!amountErr}
          aria-describedby="amount-err"
          data-testid="composer-amount"
        />
        {touched && amountErr && (
          <span id="amount-err" className="error-text">
            {amountErr}
          </span>
        )}
      </label>
      <div className="grid g2" style={{ gap: 10 }}>
        <label className="field">
          <span>{l1}</span>
          <select className="input" value={acc} onChange={(e) => setAcc(e.target.value)} data-testid="composer-account">
            {sourceList.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{l2}</span>
          <select className="input" value={counter} onChange={(e) => setCounter(e.target.value)} data-testid="composer-counter">
            {counterList.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {type === 'repayment' && (
        <div className="grid g2" style={{ gap: 10 }}>
          <label className="field">
            <span>Of which interest (optional)</span>
            <input className="input" inputMode="decimal" value={interest} onChange={(e) => setInterest(e.target.value)} placeholder="0.00" />
          </label>
          <label className="field">
            <span>Interest category</span>
            <select className="input" value={interestCat} onChange={(e) => setInterestCat(e.target.value)}>
              {expenseCats.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="grid" style={{ gridTemplateColumns: compact ? '1fr 130px' : '1fr 160px', gap: 10 }}>
        <label className="field">
          <span>Description</span>
          <input className="input" value={desc} maxLength={200} onChange={(e) => setDesc(e.target.value)} placeholder={type === 'expense' ? 'e.g. Groceries — Nimbus Grocers' : 'What is this?'} aria-invalid={touched && !!descErr} data-testid="composer-desc" />
        </label>
        <label className="field">
          <span>Date</span>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
      </div>
      {touched && descErr && <span className="error-text">{descErr}</span>}
      {error && (
        <div className="notice coral" role="alert">
          <span>!</span>
          <span>{error} Nothing was posted.</span>
        </div>
      )}
      <div className="spread">
        <span className="hint">Records an entry in your MIDAS ledger. It does not move money at any bank.</span>
        <button className="btn primary" type="submit" disabled={busy} data-testid="composer-submit">
          {busy ? 'Recording…' : 'Record'}
        </button>
      </div>
    </form>
  );
}
