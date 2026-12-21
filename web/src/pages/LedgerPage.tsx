import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { markSeen, playEvent } from '../city/bus.ts';
import { Money } from '../components/Money.tsx';
import { api, ApiError, newRequestKey } from '../lib/api.ts';
import { checkAmount, formatMoney, KIND_LABEL, parseAmount, shortDate, SUBTYPE_LABEL } from '../lib/format.ts';
import { Link, navigate, useSearch } from '../lib/router.tsx';
import { invalidate, openComposer, openEntry, toast, useStore } from '../lib/store.ts';
import type { Account, AccountType, Entry, OpResponse } from '../lib/types.ts';
import { useApi } from '../lib/useApi.ts';

const TYPE_ORDER: AccountType[] = ['asset', 'liability', 'equity', 'income', 'expense'];
const TYPE_LABEL: Record<AccountType, string> = { asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', expense: 'Expenses' };
const PAGE = 50;

function natural(type: AccountType, raw: number) {
  return type === 'asset' || type === 'expense' ? raw : -raw;
}

export function LedgerPage() {
  const search = useSearch();
  const accountId = search.get('account') ?? '';
  const { data: accData } = useApi<{ accounts: Account[] }>('/api/accounts');
  const accounts = accData?.accounts ?? [];
  const selected = accounts.find((a) => a.id === accountId) ?? null;
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(0);
  const [recMode, setRecMode] = useState(false);
  const [newAcct, setNewAcct] = useState(search.get('new') === 'account');
  const today = useStore((st) => st.auth.today);
  const [journal, setJournal] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset paging on filter change
  useEffect(() => setPage(0), [debounced, from, to, kind, accountId]);
  useEffect(() => {
    if (!accountId) setRecMode(false);
  }, [accountId]);

  const params = new URLSearchParams();
  if (debounced) params.set('search', debounced);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (kind) params.set('kind', kind);
  if (accountId) params.set('accountId', accountId);
  params.set('limit', String(PAGE));
  params.set('offset', String(page * PAGE));
  const { data, loading } = useApi<{ entries: Entry[]; total: number }>(`/api/entries?${params}`);
  const grouped = useMemo(() => TYPE_ORDER.map((t) => ({ t, list: accounts.filter((a) => a.type === t && (showArchived || !a.archived)) })), [accounts, showArchived]);
  const exportQs = new URLSearchParams();
  if (from) exportQs.set('from', from);
  if (to) exportQs.set('to', to);

  const pick = (id: string) => navigate(id ? `/ledger?account=${encodeURIComponent(id)}` : '/ledger');

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Ledger Archive</span>
          <h1 className="page-title" style={{ marginTop: 10 }}>
            The <em>Ledger</em>
          </h1>
          <p className="page-sub">Every posted entry, double-entry and immutable. Corrections are reversals — nothing is edited or deleted.</p>
        </div>
        <div className="row wrap">
          <button type="button" className="btn primary" onClick={() => openComposer()}>
            + Record
          </button>
          <button type="button" className="btn" onClick={() => setJournal(true)}>
            Journal entry
          </button>
          <button type="button" className="btn" onClick={() => setNewAcct(true)} data-testid="new-account">
            + Account
          </button>
          <Link to="/import" className="btn">
            Import CSV
          </Link>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'minmax(240px, 300px) minmax(0, 1fr)', alignItems: 'start' }} data-layout="ledger">
        <aside className="panel" style={{ padding: 12 }} aria-label="Accounts">
          <button type="button" className={`acct-row ${!accountId ? 'on' : ''}`} onClick={() => pick('')}>
            <span>All entries</span>
          </button>
          {grouped.map(({ t, list }) =>
            list.length ? (
              <div key={t} style={{ marginTop: 12 }}>
                <div className="eyebrow plain" style={{ padding: '4px 8px' }}>
                  {TYPE_LABEL[t]}
                </div>
                {list.map((a) => (
                  <button key={a.id} type="button" className={`acct-row ${accountId === a.id ? 'on' : ''}`} onClick={() => pick(a.id)} aria-pressed={accountId === a.id}>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {a.name}
                      {a.archived && <span className="faint"> · archived</span>}
                    </span>
                    <Money minor={a.balance} currency={a.currency} className="faint" />
                  </button>
                ))}
              </div>
            ) : null,
          )}
          <label className="check" style={{ marginTop: 14, padding: '0 8px' }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
          </label>
        </aside>

        <section className="stack" style={{ gap: 14, minWidth: 0 }}>
          {selected && <AccountHeader account={selected} recMode={recMode} setRecMode={setRecMode} />}
          <div className="panel" style={{ padding: 14 }}>
            <div className="row wrap" style={{ gap: 10 }}>
              <label className="field" style={{ flex: '1 1 220px' }}>
                <span>Search</span>
                <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Description, payee, memo or entry ID" data-testid="ledger-search" />
              </label>
              <div className="field">
                <span>Period</span>
                <select
                  className="input"
                  aria-label="Date range"
                  style={{ width: 150 }}
                  value=""
                  onChange={(e) => {
                    const v = e.target.value;
                    const m = today.slice(0, 7);
                    const [y, mo] = m.split('-').map(Number) as [number, number];
                    const prev = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
                    const daysAgo = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
                    const end = (mm: string) => {
                      const [yy, mn] = mm.split('-').map(Number) as [number, number];
                      return `${mm}-${String(new Date(Date.UTC(yy, mn, 0)).getUTCDate()).padStart(2, '0')}`;
                    };
                    if (v === 'month') {
                      setFrom(`${m}-01`);
                      setTo(today);
                    } else if (v === 'last') {
                      setFrom(`${prev}-01`);
                      setTo(end(prev));
                    } else if (v === '90') {
                      setFrom(daysAgo(89));
                      setTo(today);
                    } else if (v === 'ytd') {
                      setFrom(`${today.slice(0, 4)}-01-01`);
                      setTo(today);
                    } else if (v === 'all') {
                      setFrom('');
                      setTo('');
                    }
                  }}
                  data-testid="period-preset"
                >
                  <option value="">Quick range…</option>
                  <option value="month">This month</option>
                  <option value="last">Last month</option>
                  <option value="90">Last 90 days</option>
                  <option value="ytd">Year to date</option>
                  <option value="all">All time</option>
                </select>
              </div>
              <label className="field" style={{ width: 150 }}>
                <span>From</span>
                <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="field" style={{ width: 150 }}>
                <span>To</span>
                <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
              <label className="field" style={{ width: 160 }}>
                <span>Kind</span>
                <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
                  <option value="">All kinds</option>
                  {Object.entries(KIND_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <div className="field">
                <span>Export</span>
                <div className="row" style={{ gap: 6 }}>
                  <a className="btn sm" href={`/api/export/journal.csv?${exportQs}`} download>
                    CSV
                  </a>
                  <a className="btn sm" href={`/api/export/journal.json?${exportQs}`} download>
                    JSON
                  </a>
                </div>
              </div>
            </div>
          </div>

          {recMode && selected ? (
            <ReconcileTable account={selected} />
          ) : (
            <div className="panel" style={{ padding: 0, overflow: 'hidden' }}>
              <div className="table-wrap">
                <table className="ledger" aria-label="Journal entries" aria-busy={loading}>
                  <thead>
                    <tr>
                      <th style={{ width: 110 }}>Date</th>
                      <th>Description</th>
                      <th className="hide-mobile">Accounts</th>
                      <th className="hide-mobile">Kind</th>
                      <th className="amt">{selected ? `Effect on ${selected.name}` : 'Amount'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data?.entries.map((e) => {
                      const debits = e.lines.filter((l) => l.amount > 0);
                      const credits = e.lines.filter((l) => l.amount < 0);
                      const effect = selected ? natural(selected.type, e.lines.filter((l) => l.accountId === selected.id).reduce((s, l) => s + l.amount, 0)) : null;
                      return (
                        <tr key={e.id} className={`clickable ${e.reversedById ? 'reversed' : ''}`} onClick={() => openEntry(e.id)} tabIndex={0} onKeyDown={(ev) => ev.key === 'Enter' && openEntry(e.id)} data-testid="ledger-row">
                          <td className="num faint">{shortDate(e.date)}</td>
                          <td>
                            <div className="desc">{e.description}</div>
                            <div className="faint mono" style={{ fontSize: 11 }}>
                              #{e.seq}
                              {e.reversedById ? ' · reversed' : ''}
                              {e.reversesId ? ' · reversal' : ''}
                              {e.source !== 'manual' ? ` · ${e.source}` : ''}
                            </div>
                          </td>
                          <td className="hide-mobile muted" style={{ fontSize: 12.5 }}>
                            {credits.map((l) => l.accountName).join(', ')} <span className="faint">→</span> {debits.map((l) => l.accountName).join(', ')}
                          </td>
                          <td className="hide-mobile">
                            <span className={`tag ${e.kind === 'reversal' ? 'cyan' : e.kind === 'income' ? 'mint' : e.kind === 'expense' ? '' : 'gold'}`}>{KIND_LABEL[e.kind] ?? e.kind}</span>
                          </td>
                          <td className="amt">{effect !== null ? <Money minor={effect} currency={e.currency} signed tone="auto" /> : <Money minor={e.gross} currency={e.currency} />}</td>
                        </tr>
                      );
                    })}
                    {data && data.entries.length === 0 && (
                      <tr>
                        <td colSpan={5}>
                          <div className="empty">
                            <div className="display">No entries match</div>
                            Try clearing filters, or record your first transaction.
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="spread" style={{ padding: '10px 14px', borderTop: '1px solid var(--line)' }}>
                <span className="faint num" style={{ fontSize: 12.5 }}>
                  {data ? `${data.total === 0 ? 0 : page * PAGE + 1}–${Math.min((page + 1) * PAGE, data.total)} of ${data.total}` : '…'}
                </span>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                    ← Newer
                  </button>
                  <button type="button" className="btn sm" disabled={!data || (page + 1) * PAGE >= data.total} onClick={() => setPage((p) => p + 1)}>
                    Older →
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
      {newAcct && <NewAccountModal onClose={() => setNewAcct(false)} />}
      {journal && <JournalModal accounts={accounts.filter((a) => !a.archived)} onClose={() => setJournal(false)} />}
    </div>
  );
}

function AccountHeader({ account: a, recMode, setRecMode }: { account: Account; recMode: boolean; setRecMode: (b: boolean) => void }) {
  async function archive() {
    try {
      await api.patch(`/api/accounts/${a.id}`, { archived: !a.archived });
      invalidate();
      toast({ kind: 'success', title: a.archived ? 'Account restored' : 'Account archived', body: 'History is preserved either way.' });
    } catch (e) {
      toast({ kind: 'error', title: 'Could not update account', body: (e as Error).message });
    }
  }
  return (
    <div className="panel bracket spread" style={{ flexWrap: 'wrap' }}>
      <div className="figure">
        <span className="eyebrow plain">
          {SUBTYPE_LABEL[a.subtype] ?? a.subtype} · {a.type} · {a.currency}
        </span>
        <span className="display" style={{ fontSize: 30 }}>
          {a.name}
        </span>
      </div>
      <div className="row wrap" style={{ gap: 16 }}>
        <div className="figure" style={{ textAlign: 'right' }}>
          <span className="eyebrow plain" style={{ justifyContent: 'flex-end' }}>
            Balance
          </span>
          <Money minor={a.balance} currency={a.currency} className="value" />
        </div>
        {(a.type === 'asset' || a.type === 'liability') && (
          <button type="button" className="btn" aria-pressed={recMode} onClick={() => setRecMode(!recMode)} data-testid="reconcile-toggle">
            {recMode ? 'Done reconciling' : 'Reconcile'}
          </button>
        )}
        {!a.isSystem && (
          <button type="button" className="btn ghost" onClick={archive}>
            {a.archived ? 'Unarchive' : 'Archive'}
          </button>
        )}
      </div>
    </div>
  );
}

interface RecSummary {
  summary: { reconciled: number; cleared: number; uncleared: number; unclearedCount: number; total: number; currency: string };
  entries: Entry[];
}

function ReconcileTable({ account }: { account: Account }) {
  const today = useStore((s) => s.auth.today);
  const [status, setStatus] = useState<'uncleared' | 'cleared' | 'reconciled' | ''>('uncleared');
  const { data, reload } = useApi<RecSummary>(`/api/reconcile/${account.id}${status ? `?status=${status}` : ''}`, [status]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [stmtDate, setStmtDate] = useState(today);
  const [stmtBal, setStmtBal] = useState('');
  const lines = useMemo(() => (data?.entries ?? []).flatMap((e) => e.lines.filter((l) => l.accountId === account.id).map((l) => ({ e, l }))), [data, account.id]);
  const selectedSum = lines.filter(({ l }) => sel.has(l.id)).reduce((s, { l }) => s + natural(account.type, l.amount), 0);
  let stmtMinor: number | null = null;
  try {
    stmtMinor = stmtBal.trim() ? parseAmount(stmtBal, account.currency) : null;
  } catch {
    stmtMinor = null;
  }
  const clearedTotal = (data?.summary.reconciled ?? 0) + (data?.summary.cleared ?? 0) + (status === 'uncleared' ? selectedSum : 0);
  async function mark(to: 'cleared' | 'reconciled' | 'uncleared') {
    if (!sel.size) return;
    try {
      await api.post('/api/reconcile', { lineIds: [...sel], status: to, statementDate: stmtDate || null });
      toast({ kind: 'success', title: `${sel.size} line(s) marked ${to}`, body: 'Reconciliation status is stored separately; posted lines are unchanged.' });
      setSel(new Set());
      reload();
      invalidate();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not update', body: (e as Error).message });
    }
  }
  return (
    <div className="panel" data-testid="reconcile-panel">
      <div className="grid g4" style={{ marginBottom: 16 }}>
        {(
          [
            ['Reconciled', data?.summary.reconciled],
            ['Cleared', data?.summary.cleared],
            ['Uncleared', data?.summary.uncleared],
            ['Book balance', data?.summary.total],
          ] as const
        ).map(([l, v]) => (
          <div key={l} className="figure">
            <span className="eyebrow plain">{l}</span>
            <Money minor={v ?? 0} currency={account.currency} className="value" />
          </div>
        ))}
      </div>
      <div className="row wrap" style={{ gap: 10, marginBottom: 12 }}>
        <div className="seg" role="group" aria-label="Filter by status">
          {(['uncleared', 'cleared', 'reconciled', ''] as const).map((s) => (
            <button key={s || 'all'} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>
              {s || 'all'}
            </button>
          ))}
        </div>
        <label className="field" style={{ width: 150 }}>
          <span>Statement date</span>
          <input className="input" type="date" value={stmtDate} onChange={(e) => setStmtDate(e.target.value)} />
        </label>
        <label className="field" style={{ width: 170 }}>
          <span>Statement balance</span>
          <input className="input" inputMode="decimal" value={stmtBal} onChange={(e) => setStmtBal(e.target.value)} placeholder="optional" />
        </label>
        {stmtMinor !== null && (
          <div className="figure">
            <span className="eyebrow plain">Difference</span>
            <span className={`num ${stmtMinor - clearedTotal === 0 ? 'pos' : 'neg'}`}>
              {stmtMinor - clearedTotal === 0 ? '✓ ' : '≠ '}
              {formatMoney(stmtMinor - clearedTotal, account.currency, { signed: true })}
            </span>
          </div>
        )}
      </div>
      <div className="table-wrap">
        <table className="ledger">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <span className="sr-only">Select</span>
              </th>
              <th>Date</th>
              <th>Description</th>
              <th>Status</th>
              <th className="amt">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(({ e, l }) => (
              <tr key={l.id}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Select ${e.description}`}
                    checked={sel.has(l.id)}
                    onChange={(ev) => {
                      const n = new Set(sel);
                      if (ev.target.checked) n.add(l.id);
                      else n.delete(l.id);
                      setSel(n);
                    }}
                  />
                </td>
                <td className="num faint">{shortDate(e.date)}</td>
                <td>
                  <button type="button" className="btn sm ghost" style={{ padding: 0, height: 'auto' }} onClick={() => openEntry(e.id)}>
                    {e.description}
                  </button>
                </td>
                <td>
                  <span className={`tag ${l.reconciliation === 'reconciled' ? 'mint' : l.reconciliation === 'cleared' ? 'cyan' : ''}`}>{l.reconciliation}</span>
                </td>
                <td className="amt">
                  <Money minor={natural(account.type, l.amount)} currency={account.currency} signed tone="auto" />
                </td>
              </tr>
            ))}
            {lines.length === 0 && (
              <tr>
                <td colSpan={5} className="faint" style={{ padding: 24 }}>
                  No {status || ''} lines.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="row wrap" style={{ marginTop: 12 }}>
        <span className="faint num" style={{ fontSize: 12.5 }}>
          {sel.size} selected · <Money minor={selectedSum} currency={account.currency} signed />
        </span>
        <button type="button" className="btn sm" disabled={!sel.size} onClick={() => mark('cleared')}>
          Mark cleared
        </button>
        <button type="button" className="btn sm primary" disabled={!sel.size} onClick={() => mark('reconciled')} data-testid="mark-reconciled">
          Mark reconciled
        </button>
        <button type="button" className="btn sm ghost" disabled={!sel.size} onClick={() => mark('uncleared')}>
          Unmark
        </button>
      </div>
    </div>
  );
}

const SUBTYPES: Record<string, string[]> = {
  asset: ['bank', 'cash', 'wallet', 'savings', 'investment', 'receivable', 'other'],
  liability: ['credit_card', 'loan', 'payable', 'other'],
  income: ['category'],
  expense: ['category'],
  equity: ['other'],
};

export function NewAccountModal({ onClose }: { onClose: () => void }) {
  const today = useStore((s) => s.auth.today);
  const base = useStore((s) => s.auth.spaces.find((x) => x.id === s.auth.activeSpace)?.baseCurrency ?? 'INR');
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('asset');
  const [subtype, setSubtype] = useState('bank');
  const [currency, setCurrency] = useState(base);
  const [opening, setOpening] = useState('');
  const [date, setDate] = useState(today);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => newRequestKey('acct'));
  useEffect(() => setSubtype(SUBTYPES[type]![0]!), [type]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (opening.trim()) {
      const m = checkAmount(opening.replace(/^-/, ''), currency);
      if (m) return setErr(m);
    }
    setBusy(true);
    try {
      const r = await api.post<{ account: Account; openingEntryId: string | null }>('/api/accounts', { name, type, subtype, currency, openingBalance: opening.trim() || null, openingDate: date }, key);
      toast({ kind: 'success', title: `Account “${r.account.name}” created`, body: r.openingEntryId ? 'Opening balance posted against Opening Balances equity.' : undefined });
      invalidate();
      onClose();
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="na-title" onSubmit={submit} style={{ padding: 22 }}>
        <h2 id="na-title" className="display" style={{ margin: '0 0 16px', fontSize: 28, fontWeight: 400 }}>
          New account
        </h2>
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span>Name</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus data-testid="account-name" />
          </label>
          <div className="grid g3" style={{ gap: 10 }}>
            <label className="field">
              <span>Type</span>
              <select className="input" value={type} onChange={(e) => setType(e.target.value as AccountType)} data-testid="account-type">
                <option value="asset">Asset</option>
                <option value="liability">Liability</option>
                <option value="income">Income category</option>
                <option value="expense">Expense category</option>
              </select>
            </label>
            <label className="field">
              <span>Kind</span>
              <select className="input" value={subtype} onChange={(e) => setSubtype(e.target.value)}>
                {SUBTYPES[type]!.map((s) => (
                  <option key={s} value={s}>
                    {SUBTYPE_LABEL[s] ?? s}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Currency</span>
              <select className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {['INR', 'USD', 'EUR', 'GBP', 'JPY', 'SGD', 'AED', 'KWD', 'BHD', 'CHF', 'AUD', 'CAD'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>
          {currency !== base && <p className="hint">This account is not in the space’s base currency ({base}). MIDAS never converts currencies silently; it is reported separately.</p>}
          {(type === 'asset' || type === 'liability') && (
            <div className="grid g2" style={{ gap: 10 }}>
              <label className="field">
                <span>{type === 'liability' ? 'Amount owed today' : 'Current balance'} (optional)</span>
                <input className="input" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0.00" data-testid="account-opening" />
              </label>
              <label className="field">
                <span>As of</span>
                <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
            </div>
          )}
          {err && <div className="notice coral">{err}</div>}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={busy} data-testid="account-submit">
              {busy ? 'Creating…' : 'Create account'}
            </button>
          </div>
        </div>
      </form>
    </>
  );
}

function JournalModal({ accounts, onClose }: { accounts: Account[]; onClose: () => void }) {
  const today = useStore((s) => s.auth.today);
  const base = useStore((s) => s.auth.spaces.find((x) => x.id === s.auth.activeSpace)?.baseCurrency ?? 'INR');
  const [desc, setDesc] = useState('');
  const [date, setDate] = useState(today);
  const [lines, setLines] = useState([
    { accountId: '', debit: '', credit: '' },
    { accountId: '', debit: '', credit: '' },
  ]);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(() => newRequestKey('jrnl'));
  const usable = accounts.filter((a) => a.currency === base);
  const toMinor = (v: string) => {
    try {
      return v.trim() ? parseAmount(v, base) : 0;
    } catch {
      return Number.NaN;
    }
  };
  const dr = lines.reduce((s, l) => s + toMinor(l.debit), 0);
  const cr = lines.reduce((s, l) => s + toMinor(l.credit), 0);
  const balanced = Number.isFinite(dr) && Number.isFinite(cr) && dr === cr && dr > 0;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      const r = await api.post<OpResponse>(
        '/api/entries',
        { date, description: desc, currency: base, lines: lines.filter((l) => l.accountId).map((l) => ({ accountId: l.accountId, debit: l.debit || null, credit: l.credit || null })) },
        key,
      );
      if (r.event) {
        markSeen(r.event.id);
        playEvent(r.event);
      }
      toast({ kind: 'success', title: 'Journal entry posted', body: `#${r.entry.seq} · ${formatMoney(r.entry.gross, r.entry.currency)}`, action: { label: 'Open', run: () => openEntry(r.entry.id) } });
      invalidate();
      onClose();
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Failed');
    }
  }
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="j-title" onSubmit={submit} style={{ padding: 22, width: 'min(720px, calc(100vw - 24px))' }}>
        <h2 id="j-title" className="display" style={{ margin: '0 0 6px', fontSize: 28, fontWeight: 400 }}>
          General journal entry
        </h2>
        <p className="hint" style={{ marginTop: 0 }}>
          For splits and adjustments. Debits must equal credits; MIDAS rejects anything else. Base currency {base}.
        </p>
        <div className="grid" style={{ gridTemplateColumns: '1fr 160px', gap: 10, marginBottom: 12 }}>
          <label className="field">
            <span>Description</span>
            <input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} required maxLength={200} />
          </label>
          <label className="field">
            <span>Date</span>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <table className="ledger">
          <thead>
            <tr>
              <th>Account</th>
              <th className="amt">Debit</th>
              <th className="amt">Credit</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: editable rows
              <tr key={i}>
                <td>
                  <select className="input" aria-label={`Line ${i + 1} account`} value={l.accountId} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, accountId: e.target.value } : x)))}>
                    <option value="">Choose…</option>
                    {usable.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.type})
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input className="input num" aria-label={`Line ${i + 1} debit`} inputMode="decimal" value={l.debit} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, debit: e.target.value, credit: e.target.value ? '' : x.credit } : x)))} style={{ textAlign: 'right' }} />
                </td>
                <td>
                  <input className="input num" aria-label={`Line ${i + 1} credit`} inputMode="decimal" value={l.credit} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, credit: e.target.value, debit: e.target.value ? '' : x.debit } : x)))} style={{ textAlign: 'right' }} />
                </td>
                <td>
                  {lines.length > 2 && (
                    <button type="button" className="btn sm ghost icon" aria-label={`Remove line ${i + 1}`} onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                      ×
                    </button>
                  )}
                </td>
              </tr>
            ))}
            <tr>
              <td>
                <button type="button" className="btn sm ghost" onClick={() => setLines([...lines, { accountId: '', debit: '', credit: '' }])}>
                  + Line
                </button>
              </td>
              <td className="amt num">{Number.isFinite(dr) ? formatMoney(dr, base) : '—'}</td>
              <td className="amt num">{Number.isFinite(cr) ? formatMoney(cr, base) : '—'}</td>
              <td />
            </tr>
          </tbody>
        </table>
        <div className="spread" style={{ marginTop: 14 }}>
          <span className={balanced ? 'pos' : 'neg'}>{balanced ? '✓ Balanced' : `✗ Difference ${Number.isFinite(dr - cr) ? formatMoney(dr - cr, base, { signed: true }) : '—'}`}</span>
          <div className="row">
            <button type="button" className="btn ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn primary" disabled={!balanced || !desc.trim()}>
              Post entry
            </button>
          </div>
        </div>
        {err && <div className="notice coral" style={{ marginTop: 10 }}>{err}</div>}
      </form>
    </>
  );
}
