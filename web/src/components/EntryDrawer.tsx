import { useEffect, useRef, useState } from 'react';
import { playEvent } from '../city/bus.ts';
import { api, ApiError, newRequestKey } from '../lib/api.ts';
import { formatMoney, KIND_LABEL, shortDate, toDecimalString } from '../lib/format.ts';
import { navigate } from '../lib/router.tsx';
import { invalidate, openComposer, openEntry, toast, useStore } from '../lib/store.ts';
import type { DomainEvent, Entry, OpResponse } from '../lib/types.ts';
import { useApi } from '../lib/useApi.ts';

interface Detail {
  entry: Entry;
  audit: { id: number; at: string; actor: string; action: string; details: Record<string, unknown> }[];
  events: { seq: number; id: string; at: string; type: string }[];
}

export function EntryDrawer() {
  const id = useStore((s) => s.entryId);
  const today = useStore((s) => s.auth.today);
  const { data, error, reload } = useApi<Detail>(id ? `/api/entries/${encodeURIComponent(id)}` : null, [id]);
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState('');
  const [revDate, setRevDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!id) return;
    setReversing(false);
    setReason('');
    setRevDate(today);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && openEntry(null);
    window.addEventListener('keydown', onKey);
    closeRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [id, today]);

  if (!id) return null;
  const e = data?.entry?.id === id ? data.entry : undefined;
  const debit = e?.lines.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0) ?? 0;
  const credit = e?.lines.filter((l) => l.amount < 0).reduce((s, l) => s - l.amount, 0) ?? 0;

  async function reverse() {
    if (!e) return;
    setBusy(true);
    try {
      const r = await api.post<OpResponse>(`/api/entries/${e.id}/reverse`, { reason: reason.trim() || undefined, date: revDate }, newRequestKey('rev'));
      if (r.event) playEvent(r.event as DomainEvent);
      toast({ kind: 'success', title: 'Reversal posted', body: `Entry #${r.entry.seq} cancels #${e.seq}. Both remain in the audit trail.`, action: { label: 'Open reversal', run: () => openEntry(r.entry.id) } });
      invalidate();
      reload();
      setReversing(false);
    } catch (err) {
      toast({ kind: 'error', title: 'Reversal not posted', body: err instanceof ApiError ? err.message : 'Unexpected error' });
    } finally {
      setBusy(false);
    }
  }

  /** Copy an everyday entry into the composer as a NEW draft (never posts by itself). */
  function duplicate() {
    if (!e) return;
    const debit = e.lines.find((l) => l.amount > 0);
    const credit = e.lines.find((l) => l.amount < 0);
    if (!debit || !credit || e.lines.length !== 2) return;
    const amount = toDecimalString(e.gross, e.currency); // exact, no floating point
    const base = { type: e.kind, amount, description: e.description };
    const draft: Record<string, string> =
      e.kind === 'expense'
        ? { ...base, accountId: credit.accountId, categoryId: debit.accountId }
        : e.kind === 'transfer'
          ? { ...base, fromAccountId: credit.accountId, toAccountId: debit.accountId }
          : { ...base, accountId: debit.accountId, categoryId: credit.accountId };
    openEntry(null);
    openComposer(e.kind, draft);
  }
  const canDuplicate = !!e && ['income', 'expense', 'transfer', 'refund'].includes(e.kind) && e.lines.length === 2;

  async function replay() {
    if (!data) return;
    const ev = data.events[0];
    if (!ev) return;
    const full = await api.get<{ events: DomainEvent[] }>(`/api/events?after=${ev.seq - 1}&limit=1`);
    const de = full.events.find((x) => x.id === ev.id);
    if (de) {
      playEvent(de, { replay: true });
      openEntry(null);
      if (location.pathname !== '/') navigate('/');
      toast({ kind: 'info', title: 'Replaying courier journey', body: 'Visual replay only — nothing is posted again.' });
    }
  }

  return (
    <>
      <div className="scrim" onClick={() => openEntry(null)} aria-hidden="true" />
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="entry-title">
        <div className="drawer-head">
          <div className="stack" style={{ gap: 6 }}>
            <span className="eyebrow">Journal entry {e ? `#${e.seq}` : ''}</span>
            <h2 id="entry-title" className="display" style={{ margin: 0, fontSize: 28, lineHeight: 1.1 }}>
              {e?.description ?? (error ? 'Entry not found' : 'Loading…')}
            </h2>
            {e && (
              <div className="row wrap" style={{ gap: 6 }}>
                <span className="tag gold">{KIND_LABEL[e.kind] ?? e.kind}</span>
                <span className="tag">{shortDate(e.date)}</span>
                <span className="tag">source: {e.source}</span>
                {e.reversedById && <span className="tag coral">Reversed</span>}
                {e.reversesId && <span className="tag cyan">Reversal</span>}
                <span className="tag mint">Recorded in MIDAS · not a bank transfer</span>
              </div>
            )}
          </div>
          <button ref={closeRef} type="button" className="btn ghost icon" aria-label="Close entry details" onClick={() => openEntry(null)}>
            ×
          </button>
        </div>
        <div className="drawer-body">
          {error && <p className="error-text">{error.message}</p>}
          {e && (
            <div className="stack" style={{ gap: 22 }}>
              <div className="figure">
                <span className="eyebrow plain">Amount</span>
                <span className="value xl num">{formatMoney(e.gross, e.currency)}</span>
              </div>
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>
                  Lines
                </div>
                <table className="ledger" aria-label="Journal lines">
                  <thead>
                    <tr>
                      <th>Account</th>
                      <th className="amt">Debit</th>
                      <th className="amt">Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {e.lines.map((l) => (
                      <tr key={l.id}>
                        <td>
                          <div>{l.accountName}</div>
                          <div className="faint" style={{ fontSize: 11.5 }}>
                            {l.accountType} · {l.reconciliation}
                          </div>
                        </td>
                        <td className="amt">{l.amount > 0 ? formatMoney(l.amount, l.currency) : ''}</td>
                        <td className="amt">{l.amount < 0 ? formatMoney(-l.amount, l.currency) : ''}</td>
                      </tr>
                    ))}
                    <tr>
                      <td>
                        <strong>Total</strong>{' '}
                        <span className={debit === credit ? 'pos' : 'neg'} style={{ fontSize: 12 }}>
                          {debit === credit ? '✓ balanced' : '✗ unbalanced'}
                        </span>
                      </td>
                      <td className="amt">
                        <strong>{formatMoney(debit, e.currency)}</strong>
                      </td>
                      <td className="amt">
                        <strong>{formatMoney(credit, e.currency)}</strong>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <dl className="kv">
                <dt>Entry ID</dt>
                <dd className="mono">{e.id}</dd>
                <dt>Transaction date</dt>
                <dd>{shortDate(e.date)}</dd>
                <dt>Posted at</dt>
                <dd className="mono">{e.postedAt}</dd>
                <dt>Created at</dt>
                <dd className="mono">{e.createdAt}</dd>
                <dt>Currency</dt>
                <dd>{e.currency}</dd>
                {e.memo && (
                  <>
                    <dt>Memo</dt>
                    <dd>{e.memo}</dd>
                  </>
                )}
                {e.idempotencyKey && (
                  <>
                    <dt>Request key</dt>
                    <dd className="mono">{e.idempotencyKey}</dd>
                  </>
                )}
                {e.reversesId && (
                  <>
                    <dt>Reverses</dt>
                    <dd>
                      <button type="button" className="btn sm ghost mono" onClick={() => openEntry(e.reversesId)}>
                        {e.reversesId} →
                      </button>
                    </dd>
                  </>
                )}
                {e.reversedById && (
                  <>
                    <dt>Reversed by</dt>
                    <dd>
                      <button type="button" className="btn sm ghost mono" onClick={() => openEntry(e.reversedById)}>
                        {e.reversedById} →
                      </button>
                    </dd>
                  </>
                )}
                {e.importBatchId && (
                  <>
                    <dt>Import batch</dt>
                    <dd className="mono">{e.importBatchId}</dd>
                  </>
                )}
                {e.recurringId && (
                  <>
                    <dt>Recurring rule</dt>
                    <dd className="mono">{e.recurringId}</dd>
                  </>
                )}
                {e.proposalId && (
                  <>
                    <dt>AI proposal</dt>
                    <dd className="mono">{e.proposalId} (approved by owner)</dd>
                  </>
                )}
              </dl>
              <div className="row wrap">
                {data!.events.length > 0 && (
                  <button type="button" className="btn" onClick={replay}>
                    ▶ Replay courier (visual only)
                  </button>
                )}
                {canDuplicate && (
                  <button type="button" className="btn" onClick={duplicate} data-testid="duplicate-entry">
                    Duplicate as new draft
                  </button>
                )}
                {!e.reversedById && !e.reversesId && !reversing && (
                  <button type="button" className="btn danger" onClick={() => setReversing(true)}>
                    Reverse entry…
                  </button>
                )}
              </div>
              {reversing && (
                <div className="panel" style={{ padding: 16 }}>
                  <p style={{ marginTop: 0 }} className="muted">
                    MIDAS never deletes or edits posted entries. Reversing posts a mirror entry that cancels this one; both stay in the audit trail.
                  </p>
                  <div className="grid g2" style={{ gap: 10 }}>
                    <label className="field">
                      <span>Reason</span>
                      <input className="input" value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="e.g. Entered twice" maxLength={300} />
                    </label>
                    <label className="field">
                      <span>Reversal date</span>
                      <input className="input" type="date" value={revDate} onChange={(ev) => setRevDate(ev.target.value)} />
                    </label>
                  </div>
                  <div className="row" style={{ marginTop: 12 }}>
                    <button type="button" className="btn danger" disabled={busy} onClick={reverse} data-testid="confirm-reverse">
                      {busy ? 'Posting…' : 'Post reversal'}
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setReversing(false)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>
                  Audit trail
                </div>
                <ol className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 8 }}>
                  {data!.audit.map((a) => (
                    <li key={a.id} className="row" style={{ alignItems: 'flex-start', fontSize: 12.5 }}>
                      <span className="mono faint" style={{ minWidth: 150 }}>
                        {a.at.replace('T', ' ').slice(0, 19)}
                      </span>
                      <span>
                        <strong>{a.action}</strong> <span className="muted">by {a.actor}</span>
                      </span>
                    </li>
                  ))}
                  {data!.events.map((ev) => (
                    <li key={ev.id} className="row" style={{ alignItems: 'flex-start', fontSize: 12.5 }}>
                      <span className="mono faint" style={{ minWidth: 150 }}>
                        {ev.at.replace('T', ' ').slice(0, 19)}
                      </span>
                      <span>
                        <strong>event {ev.type}</strong> <span className="mono faint">{ev.id}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
