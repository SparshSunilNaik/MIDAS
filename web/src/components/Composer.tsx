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
import { api, ApiError, newRequestKey, postWithRetry } from '../lib/api.ts';
import { checkAmount, formatMoney, parseAmount } from '../lib/format.ts';
import { Link } from '../lib/router.tsx';
import { invalidate, openEntry, toast, useStore } from '../lib/store.ts';
import type { Account, OpResponse } from '../lib/types.ts';
import { useApi } from '../lib/useApi.ts';

type OpType = 'expense' | 'income' | 'refund' | 'transfer' | 'borrow' | 'repayment';

const TYPES: { id: OpType; label: string }[] = [
  { id: 'expense', label: 'Expense' },
  { id: 'income', label: 'Income' },
  { id: 'transfer', label: 'Transfer' },
  { id: 'refund', label: 'Refund' },
  { id: 'repayment', label: 'Repay' },
  { id: 'borrow', label: 'Borrow' },
];

interface Template {
  id: string;
  name: string;
  operation: Record<string, string | number | null>;
}

/** Remember the last accounts used per operation type (per space, this browser only). */
function recentKey(space: string | null, type: string) {
  return `midas.recent.${space ?? 'none'}.${type}`;
}
function readRecent(space: string | null, type: string): { acc?: string; counter?: string } {
  try {
    return JSON.parse(localStorage.getItem(recentKey(space, type)) ?? '{}');
  } catch {
    return {};
  }
}
function writeRecent(space: string | null, type: string, v: { acc: string; counter: string }) {
  try {
    localStorage.setItem(recentKey(space, type), JSON.stringify(v));
  } catch {
    /* storage unavailable */
  }
}

/** Map a stored operation shape (API field names) onto composer fields. */
function fieldsFromOperation(op: Record<string, unknown>) {
  const t = String(op.type ?? 'expense') as OpType;
  const str = (k: string) => (typeof op[k] === 'string' ? (op[k] as string) : '');
  let acc = '';
  let counter = '';
  if (t === 'transfer') {
    acc = str('fromAccountId');
    counter = str('toAccountId');
  } else if (t === 'borrow') {
    acc = str('liabilityId');
    counter = str('accountId');
  } else if (t === 'repayment') {
    acc = str('accountId');
    counter = str('liabilityId');
  } else {
    acc = str('accountId');
    counter = str('categoryId');
  }
  return { type: t, acc, counter, amount: str('amount'), desc: str('description') };
}

export function Composer({ compact = false, initialType, onDone, draft }: { compact?: boolean; initialType?: string; onDone?: () => void; draft?: Record<string, string> }) {
  const today = useStore((s) => s.auth.today);
  const space = useStore((s) => s.auth.activeSpace);
  const { data } = useApi<{ accounts: Account[] }>('/api/accounts');
  const { data: tplData, reload: reloadTemplates } = useApi<{ templates: Template[] }>(compact ? null : '/api/templates');
  const accounts = (data?.accounts ?? []).filter((a) => !a.archived);
  const init = draft ? fieldsFromOperation(draft) : null;
  const [type, setType] = useState<OpType>(init?.type ?? ((TYPES.find((t) => t.id === initialType)?.id ?? 'expense') as OpType));
  const [amount, setAmount] = useState(init?.amount ?? '');
  const [interest, setInterest] = useState('');
  const [desc, setDesc] = useState(init?.desc ?? '');
  const [date, setDate] = useState(today);
  const [acc, setAcc] = useState(init?.acc ?? '');
  const [counter, setCounter] = useState(init?.counter ?? '');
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

  const sourceList = type === 'borrow' ? liabilities : type === 'repayment' ? assets : money;
  const counterList =
    type === 'expense' || type === 'refund' ? expenseCats : type === 'income' ? incomeCats : type === 'transfer' ? money.filter((a) => a.id !== acc) : type === 'repayment' ? liabilities : assets;

  // keep selections valid when the type changes, preferring the accounts used last time
  useEffect(() => {
    const recent = readRecent(space, type);
    if (!sourceList.find((a) => a.id === acc)) setAcc((sourceList.find((a) => a.id === recent.acc) ?? sourceList[0])?.id ?? '');
    if (!counterList.find((a) => a.id === counter)) setCounter((counterList.find((a) => a.id === recent.counter && a.id !== acc) ?? counterList.find((a) => a.id !== acc))?.id ?? '');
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
      case 'refund':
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
      writeRecent(space, type, { acc, counter });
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
      refund: ['Refunded to', 'Category it reduces'],
      transfer: ['From account', 'To account'],
      borrow: ['Liability', 'Received into'],
      repayment: ['Paid from', 'Liability'],
    })[t];
  const [l1, l2] = label(type);

  function applyTemplate(id: string) {
    const t = tplData?.templates.find((x) => x.id === id);
    if (!t) return;
    const f = fieldsFromOperation(t.operation);
    setType(f.type);
    setAcc(f.acc);
    setCounter(f.counter);
    if (f.amount) setAmount(f.amount);
    if (f.desc) setDesc(f.desc);
    api.post(`/api/templates/${t.id}/use`, {}).catch(() => {});
    toast({ kind: 'info', title: `Template “${t.name}” applied`, body: 'Review the fields, then press Record. Nothing is posted automatically.' }, 3500);
  }

  async function saveTemplate() {
    const name = prompt('Template name', desc.trim() || 'My template');
    if (!name) return;
    const operation: Record<string, string> = { type, description: desc.trim(), amount: amount.trim() };
    if (type === 'transfer') Object.assign(operation, { fromAccountId: acc, toAccountId: counter });
    else if (type === 'borrow') Object.assign(operation, { liabilityId: acc, accountId: counter });
    else if (type === 'repayment') Object.assign(operation, { accountId: acc, liabilityId: counter });
    else Object.assign(operation, { accountId: acc, categoryId: counter });
    try {
      await api.post('/api/templates', { name, operation });
      reloadTemplates();
      toast({ kind: 'success', title: 'Template saved', body: 'Pick it from Templates next time. Templates only pre-fill the form.' });
    } catch (e) {
      toast({ kind: 'error', title: 'Template not saved', body: (e as Error).message });
    }
  }

  if (data && money.length === 0) {
    return (
      <div className="stack" style={{ gap: 8 }}>
        <p className="muted" style={{ margin: 0 }}>Add the account money comes from or goes into first — a bank account, cash wallet or card.</p>
        <Link to="/ledger?new=account" className="btn primary sm" style={{ alignSelf: 'flex-start' }} onClick={() => onDone?.()}>
          + Add an account
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="stack" style={{ gap: compact ? 10 : 14 }} aria-label="Record a transaction" noValidate>
      {!compact && (
        <div className="row wrap" style={{ gap: 8 }}>
          <label className="sr-only" htmlFor="tpl-select">
            Apply a template
          </label>
          <select id="tpl-select" className="input" style={{ width: 'auto', height: 30, fontSize: 12.5 }} value="" onChange={(e) => e.target.value && applyTemplate(e.target.value)} data-testid="template-select">
            <option value="">{tplData?.templates.length ? 'Templates…' : 'No templates yet'}</option>
            {tplData?.templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button type="button" className="btn sm ghost" onClick={saveTemplate} disabled={!acc || !counter} data-testid="template-save">
            Save as template
          </button>
          {draft && <span className="tag gold">Draft copied — review before recording</span>}
        </div>
      )}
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
        <span className="hint">
          {type === 'refund' ? 'A refund reduces the category’s spending — it is not income. ' : ''}Records an entry in your MIDAS ledger. It does not move money at any bank.
        </span>
        <button className="btn primary" type="submit" disabled={busy} data-testid="composer-submit">
          {busy ? 'Recording…' : 'Record'}
        </button>
      </div>
    </form>
  );
}
