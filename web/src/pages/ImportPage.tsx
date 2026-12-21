import '../styles/council.css';
import { type ChangeEvent, useEffect, useMemo, useState } from 'react';
import { api, ApiError, newRequestKey } from '../lib/api.ts';
import { formatMoney, shortDate } from '../lib/format.ts';
import { invalidate, openEntry, toast } from '../lib/store.ts';
import type { Account } from '../lib/types.ts';
import { useApi } from '../lib/useApi.ts';

const MAX_BYTES = 2 * 1024 * 1024;
const DATE_FORMATS = ['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD-MM-YYYY', 'DD.MM.YYYY'] as const;

/** A few rows copied from tests/fixtures/synthetic-bank.csv — entirely fictional. */
const SAMPLE_CSV = `Date,Description,Debit,Credit,Currency,Reference
01/03/2026,Orbit Payroll Co — March salary,,"85,000.00",INR,SYN-1001
02/03/2026,Nimbus Grocers,"2,450.50",,INR,SYN-1002
03/03/2026,Orbit Transit card top-up,500.00,,INR,SYN-1003
04/03/2026,Lumen Cafe,180.00,,INR,SYN-1004
05/03/2026,Skyline Rentals — March rent,"22,000.00",,INR,SYN-1005
06/03/2026,Nimbus Grocers,"1,120.75",,INR,SYN-1006
07/03/2026,Aurora Power & Light,"1,845.00",,INR,SYN-1007
08/03/2026,Lumen Cafe,220.00,,INR,SYN-1008
09/03/2026,Orbit Transit,300.00,,INR,SYN-1009
10/03/2026,Quasar Books,649.00,,INR,SYN-1010
11/03/2026,Refund — Quasar Books,,649.00,INR,SYN-1011
`;

interface Inspect {
  headers: string[];
  sample: Record<string, string>[];
  rowCount: number;
  rowErrors: { row: number; message: string }[];
  guess: Partial<Record<string, unknown>>;
}
interface PreviewRow {
  rowNo: number;
  status: 'ready' | 'duplicate' | 'error';
  date: string | null;
  description: string | null;
  amount: number | null;
  currency: string | null;
  kind: string | null;
  categoryName: string | null;
  externalId: string | null;
  duplicateReason: string | null;
  duplicateOf: string | null;
  message: string | null;
}
interface Preview {
  fileName: string;
  fileSha256: string;
  accountName: string;
  currency: string;
  rows: PreviewRow[];
  summary: {
    total: number;
    ready: number;
    duplicate: number;
    error: number;
    inflow: number;
    outflow: number;
  };
  previouslyImported: { batchId: string; createdAt: string; status: string }[];
}
interface CommitResult {
  batchId: string;
  posted: number;
  duplicates: number;
  errors: number;
  skipped: number;
  entryIds: string[];
  replayed: boolean;
}
interface Batch {
  id: string;
  createdAt: string;
  fileName: string;
  accountName: string;
  rowCount: number;
  postedCount: number;
  duplicateCount: number;
  errorCount: number;
  status: 'committed' | 'rolled_back';
}

type Strategy = 'signed' | 'split' | 'direction';

const DUP_REASON: Record<string, string> = {
  external_id: 'same reference already imported',
  fingerprint: 'identical row already imported',
  ledger_match: 'matches an existing ledger entry',
  file_external_id: 'reference repeated in this file',
};

const STEPS = ['Choose file', 'Map columns', 'Preview', 'Confirm'];

export function ImportPage() {
  const { data: acc } = useApi<{ accounts: Account[] }>('/api/accounts');
  const history = useApi<{ imports: Batch[] }>('/api/imports');
  const accounts = (acc?.accounts ?? []).filter((a) => !a.archived);
  const moneyAccounts = accounts.filter((a) => a.type === 'asset' || a.type === 'liability');
  const incomeCats = accounts.filter((a) => a.type === 'income');
  const expenseCats = accounts.filter((a) => a.type === 'expense');
  const ruleTargets = accounts.filter((a) => a.type !== 'equity');

  const [step, setStep] = useState(0);
  const [fileName, setFileName] = useState('');
  const [text, setText] = useState('');
  const [accountId, setAccountId] = useState('');
  const [inspect, setInspect] = useState<Inspect | null>(null);
  const [strategy, setStrategy] = useState<Strategy>('signed');
  const [cols, setCols] = useState<Record<string, string>>({});
  const [dirDebit, setDirDebit] = useState('DR, debit, D');
  const [dirCredit, setDirCredit] = useState('CR, credit, C');
  const [dateFormat, setDateFormat] = useState<(typeof DATE_FORMATS)[number]>('YYYY-MM-DD');
  const [amountSign, setAmountSign] = useState<'positive_is_inflow' | 'positive_is_outflow'>(
    'positive_is_inflow',
  );
  const [decimalSeparator, setDecimalSeparator] = useState<'.' | ','>('.');
  const [defIncome, setDefIncome] = useState('');
  const [defExpense, setDefExpense] = useState('');
  const [rules, setRules] = useState<{ id: number; contains: string; categoryId: string }[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [commitKey, setCommitKey] = useState<string | null>(null);

  useEffect(() => {
    if (!accountId && moneyAccounts[0])
      setAccountId(moneyAccounts.find((a) => a.subtype === 'bank')?.id ?? moneyAccounts[0].id);
    if (!defIncome && incomeCats[0]) setDefIncome(incomeCats[0].id);
    if (!defExpense && expenseCats[0])
      setDefExpense((expenseCats.find((c) => /uncategori|misc|other|general/i.test(c.name)) ?? expenseCats[0]).id);
  }, [moneyAccounts, incomeCats, expenseCats, accountId, defIncome, defExpense]);

  const mapping = useMemo(() => {
    const m: Record<string, unknown> = {
      date: cols.date,
      description: cols.description,
      dateFormat,
      amountSign,
      decimalSeparator,
    };
    if (strategy === 'signed') m.amount = cols.amount;
    if (strategy === 'split') {
      m.debit = cols.debit;
      m.credit = cols.credit;
    }
    if (strategy === 'direction') {
      m.amount = cols.amount;
      const split = (s: string) =>
        s
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);
      m.direction = { column: cols.direction, debitValues: split(dirDebit), creditValues: split(dirCredit) };
    }
    for (const k of ['currency', 'category', 'externalId']) if (cols[k]) m[k] = cols[k];
    return m;
  }, [cols, strategy, dateFormat, amountSign, decimalSeparator, dirDebit, dirCredit]);

  const mappingReady =
    !!cols.date &&
    !!cols.description &&
    (strategy === 'signed'
      ? !!cols.amount
      : strategy === 'split'
        ? !!cols.debit && !!cols.credit
        : !!cols.amount && !!cols.direction);

  function reset() {
    setStep(0);
    setText('');
    setFileName('');
    setInspect(null);
    setPreview(null);
    setResult(null);
    setErr(null);
    setCommitKey(null);
  }

  async function loadText(name: string, t: string) {
    setErr(null);
    setFileName(name);
    setText(t);
    setPreview(null);
    setResult(null);
    setBusy(true);
    try {
      const r = await api.post<Inspect>('/api/imports/inspect', { text: t });
      setInspect(r);
      const g = r.guess as Record<string, unknown>;
      const next: Record<string, string> = {};
      for (const k of [
        'date',
        'description',
        'amount',
        'debit',
        'credit',
        'currency',
        'category',
        'externalId',
      ])
        if (typeof g[k] === 'string') next[k] = g[k] as string;
      setCols(next);
      setStrategy(next.debit && next.credit ? 'split' : 'signed');
      if (typeof g.dateFormat === 'string') setDateFormat(g.dateFormat as (typeof DATE_FORMATS)[number]);
    } catch (e) {
      setInspect(null);
      setErr(e instanceof ApiError ? e.message : 'Could not read that file');
    } finally {
      setBusy(false);
    }
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setErr(
        'That file is larger than 2 MB. Split it into smaller statements and import them one at a time.',
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => loadText(f.name, String(reader.result ?? ''));
    reader.onerror = () => setErr('The browser could not read that file');
    reader.readAsText(f);
  }

  const payload = () => ({
    fileName: fileName || 'import.csv',
    text,
    accountId,
    mapping,
    defaultIncomeCategoryId: defIncome || null,
    defaultExpenseCategoryId: defExpense || null,
    rules: rules
      .filter((r) => r.contains.trim() && r.categoryId)
      .map(({ contains, categoryId }) => ({ contains, categoryId })),
  });

  async function runPreview() {
    setBusy(true);
    setErr(null);
    try {
      const p = await api.post<Preview>('/api/imports/preview', payload());
      setPreview(p);
      setCommitKey(newRequestKey('imp'));
      setStep(2);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Preview failed');
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<CommitResult>(
        '/api/imports/commit',
        { ...payload(), confirm: true, skipDuplicates },
        commitKey ?? newRequestKey('imp'),
      );
      setResult(r);
      setStep(3);
      invalidate();
      history.reload();
      toast({
        kind: 'success',
        title: r.replayed ? 'Import already committed — nothing duplicated' : `Imported ${r.posted} entries`,
        body: `${r.duplicates} duplicates skipped · ${r.errors} error rows · batch ${r.batchId}`,
      });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Import failed — nothing was posted');
    } finally {
      setBusy(false);
    }
  }

  async function rollback(b: Batch) {
    if (
      !window.confirm(
        `Roll back "${b.fileName}"? MIDAS will post reversing entries for its ${b.postedCount} imported entries. Nothing is deleted; the audit trail keeps both.`,
      )
    )
      return;
    try {
      const r = await api.post<{ reversed: number }>(`/api/imports/${b.id}/rollback`, {
        reason: 'Rolled back from the import page',
      });
      toast({
        kind: 'success',
        title: 'Import rolled back',
        body: `${r.reversed} reversing entries posted.`,
      });
      history.reload();
      invalidate();
    } catch (e) {
      toast({
        kind: 'error',
        title: 'Rollback failed',
        body: e instanceof ApiError ? e.message : 'Unexpected error',
      });
    }
  }

  const headers = inspect?.headers ?? [];
  const colSelect = (key: string, label: string, optional = false) => (
    <label className="field" key={key}>
      <span>
        {label}
        {optional ? ' (optional)' : ''}
      </span>
      <select
        className="input"
        value={cols[key] ?? ''}
        onChange={(e) => setCols({ ...cols, [key]: e.target.value })}
        data-testid={`map-${key}`}
      >
        <option value="">{optional ? '— none —' : '— choose column —'}</option>
        {headers.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
    </label>
  );
  const cur = preview?.currency ?? accounts.find((a) => a.id === accountId)?.currency ?? 'INR';

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Ledger · Import</span>
          <h1 className="page-title" style={{ marginTop: 10 }}>
            Import a <em>statement</em>
          </h1>
          <p className="page-sub">
            Bring in a CSV from your bank. Every row is checked, previewed and posted through the same
            double-entry rules as a manual entry. Duplicates are detected, and nothing in the file is ever
            executed — no formulas, no macros.
          </p>
        </div>
      </div>

      <ol className="steps" aria-label="Import steps">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={step === i ? 'step' : undefined} className={step > i ? 'done' : ''}>
            <span className="n">{step > i ? '✓' : i + 1}</span>
            {s}
          </li>
        ))}
      </ol>

      {err && (
        <div className="notice coral" role="alert" style={{ marginBottom: 16 }}>
          <span>!</span>
          <span>{err}</span>
        </div>
      )}

      {step === 0 && (
        <section className="panel bracket" aria-labelledby="s1-h">
          <div className="panel-head">
            <span className="eyebrow" id="s1-h">
              1 · Choose a file and the account it belongs to
            </span>
          </div>
          <div className="grid g2">
            <div className="stack">
              <label className="field">
                <span>CSV file (max 2 MB, header row required)</span>
                <input
                  className="input"
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  onChange={onFile}
                  data-testid="import-file"
                  style={{ paddingTop: 6 }}
                />
              </label>
              <div className="row wrap">
                <button
                  type="button"
                  className="btn"
                  onClick={() => loadText('synthetic-sample.csv', SAMPLE_CSV)}
                  data-testid="import-sample"
                >
                  Use synthetic sample
                </button>
                <span className="hint">Eleven fictional rows — safe to try.</span>
              </div>
            </div>
            <label className="field">
              <span>Statement account</span>
              <select
                className="input"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                data-testid="import-account"
              >
                {moneyAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.currency}
                  </option>
                ))}
              </select>
              <span className="hint">
                Rows must be in this account's currency — MIDAS never converts currencies silently.
              </span>
            </label>
          </div>
          {inspect && (
            <div style={{ marginTop: 18 }}>
              <div className="spread wrap" style={{ marginBottom: 8 }}>
                <span className="muted">
                  <strong style={{ color: 'var(--text)' }}>{fileName}</strong> · {inspect.rowCount} rows ·{' '}
                  {inspect.headers.length} columns
                  {inspect.rowErrors.length > 0 && (
                    <span className="neg"> · {inspect.rowErrors.length} malformed rows</span>
                  )}
                </span>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => setStep(1)}
                  disabled={!accountId}
                  data-testid="import-next"
                >
                  Map columns →
                </button>
              </div>
              <div className="table-wrap">
                <table className="ledger">
                  <thead>
                    <tr>
                      {inspect.headers.map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {inspect.sample.slice(0, 5).map((r) => (
                      <tr key={inspect.headers.map((h) => r[h]).join('|')}>
                        {inspect.headers.map((h) => (
                          <td key={h} className="mono" style={{ whiteSpace: 'nowrap' }}>
                            {r[h]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {step === 1 && inspect && (
        <section className="panel" aria-labelledby="s2-h">
          <div className="panel-head">
            <span className="eyebrow" id="s2-h">
              2 · Map columns
            </span>
            <button type="button" className="btn sm ghost" onClick={() => setStep(0)}>
              ← Back
            </button>
          </div>
          <div className="stack" style={{ gap: 18 }}>
            <div className="grid g3">
              {colSelect('date', 'Date')}
              {colSelect('description', 'Description')}
              <label className="field">
                <span>Date format</span>
                <select
                  className="input"
                  value={dateFormat}
                  onChange={(e) => setDateFormat(e.target.value as (typeof DATE_FORMATS)[number])}
                >
                  {DATE_FORMATS.map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="field">
              <span>How are amounts written?</span>
              <fieldset
                className="seg"
                style={{ margin: 0, minWidth: 0, alignSelf: 'flex-start', flexWrap: 'wrap' }}
              >
                <legend className="sr-only">Amount strategy</legend>
                {(
                  [
                    ['signed', 'One signed column'],
                    ['split', 'Debit + credit columns'],
                    ['direction', 'Amount + direction column'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={strategy === id}
                    onClick={() => setStrategy(id)}
                  >
                    {label}
                  </button>
                ))}
              </fieldset>
            </div>
            <div className="grid g3">
              {strategy === 'signed' && (
                <>
                  {colSelect('amount', 'Amount')}
                  <label className="field">
                    <span>Sign convention</span>
                    <select
                      className="input"
                      value={amountSign}
                      onChange={(e) => setAmountSign(e.target.value as typeof amountSign)}
                    >
                      <option value="positive_is_inflow">Positive = money in</option>
                      <option value="positive_is_outflow">Positive = money out</option>
                    </select>
                  </label>
                </>
              )}
              {strategy === 'split' && (
                <>
                  {colSelect('debit', 'Debit (money out)')}
                  {colSelect('credit', 'Credit (money in)')}
                </>
              )}
              {strategy === 'direction' && (
                <>
                  {colSelect('amount', 'Amount (absolute)')}
                  {colSelect('direction', 'Direction column')}
                  <div className="stack" style={{ gap: 8 }}>
                    <label className="field">
                      <span>Values meaning money out</span>
                      <input
                        className="input"
                        value={dirDebit}
                        onChange={(e) => setDirDebit(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Values meaning money in</span>
                      <input
                        className="input"
                        value={dirCredit}
                        onChange={(e) => setDirCredit(e.target.value)}
                      />
                    </label>
                  </div>
                </>
              )}
              <label className="field">
                <span>Decimal separator</span>
                <select
                  className="input"
                  value={decimalSeparator}
                  onChange={(e) => setDecimalSeparator(e.target.value as '.' | ',')}
                >
                  <option value=".">1,234.56</option>
                  <option value=",">1.234,56</option>
                </select>
              </label>
            </div>
            <div className="grid g3">
              {colSelect('externalId', 'Transaction reference', true)}
              {colSelect('category', 'Category', true)}
              {colSelect('currency', 'Currency', true)}
            </div>
            <div className="grid g2">
              <label className="field">
                <span>Default category for money in</span>
                <select className="input" value={defIncome} onChange={(e) => setDefIncome(e.target.value)}>
                  {incomeCats.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Default category for money out</span>
                <select className="input" value={defExpense} onChange={(e) => setDefExpense(e.target.value)}>
                  {expenseCats.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              <span className="eyebrow">Category rules</span>
              <span className="hint">
                First match wins. A rule pointing at one of your own accounts records the row as a transfer
                (e.g. card bill payments), so it never counts as spending.
              </span>
              {rules.map((r, i) => (
                <div key={r.id} className="row wrap" style={{ gap: 8 }}>
                  <input
                    className="input"
                    style={{ maxWidth: 240 }}
                    placeholder="Description contains…"
                    aria-label={`Rule ${i + 1} text`}
                    value={r.contains}
                    onChange={(e) =>
                      setRules(rules.map((x, j) => (j === i ? { ...x, contains: e.target.value } : x)))
                    }
                  />
                  <span className="faint">→</span>
                  <select
                    className="input"
                    style={{ maxWidth: 240 }}
                    aria-label={`Rule ${i + 1} category`}
                    value={r.categoryId}
                    onChange={(e) =>
                      setRules(rules.map((x, j) => (j === i ? { ...x, categoryId: e.target.value } : x)))
                    }
                  >
                    {ruleTargets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.type})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn sm ghost"
                    onClick={() => setRules(rules.filter((_, j) => j !== i))}
                    aria-label={`Remove rule ${i + 1}`}
                  >
                    Remove
                  </button>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="btn sm"
                  disabled={rules.length >= 50}
                  onClick={() =>
                    setRules([
                      ...rules,
                      { id: Date.now(), contains: '', categoryId: expenseCats[0]?.id ?? '' },
                    ])
                  }
                >
                  + Add rule
                </button>
              </div>
            </div>
            <div className="spread wrap">
              <span className="hint">
                {mappingReady
                  ? 'Ready to preview. Nothing is posted until you confirm.'
                  : 'Choose the date, description and amount columns.'}
              </span>
              <button
                type="button"
                className="btn primary"
                disabled={!mappingReady || busy}
                onClick={runPreview}
                data-testid="import-preview"
              >
                {busy ? 'Checking rows…' : 'Preview import →'}
              </button>
            </div>
          </div>
        </section>
      )}

      {step === 2 && preview && (
        <section className="panel" aria-labelledby="s3-h">
          <div className="panel-head">
            <span className="eyebrow" id="s3-h">
              3 · Preview · {preview.fileName} → {preview.accountName}
            </span>
            <button type="button" className="btn sm ghost" onClick={() => setStep(1)}>
              ← Mapping
            </button>
          </div>
          <div className="grid g4" style={{ marginBottom: 14 }}>
            <div className="figure">
              <span className="eyebrow plain">Ready to post</span>
              <span className="value num pos" data-testid="preview-ready">
                {preview.summary.ready}
              </span>
            </div>
            <div className="figure">
              <span className="eyebrow plain">Duplicates</span>
              <span className="value num goldtext" data-testid="preview-duplicates">
                {preview.summary.duplicate}
              </span>
            </div>
            <div className="figure">
              <span className="eyebrow plain">Errors</span>
              <span className={`value num ${preview.summary.error ? 'neg' : ''}`}>
                {preview.summary.error}
              </span>
            </div>
            <div className="figure">
              <span className="eyebrow plain">In / out (ready rows)</span>
              <span className="num" style={{ fontSize: 15 }}>
                <span className="pos">+{formatMoney(preview.summary.inflow, cur)}</span> / −
                {formatMoney(preview.summary.outflow, cur)}
              </span>
            </div>
          </div>
          {preview.previouslyImported.length > 0 && (
            <div className="notice" style={{ marginBottom: 12 }}>
              <span>!</span>
              <span>
                This exact file was imported before (
                {preview.previouslyImported
                  .map((p) => `${p.createdAt.slice(0, 10)} · ${p.status}`)
                  .join(', ')}
                ). Rows already imported are marked as duplicates and will not be posted again.
              </span>
            </div>
          )}
          <div className="table-wrap" style={{ maxHeight: 460 }}>
            <table className="ledger" data-testid="preview-table">
              <thead>
                <tr>
                  <th>Row</th>
                  <th>Status</th>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Recorded as</th>
                  <th className="amt">Amount</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.rowNo} className={r.status !== 'ready' ? 'reversed' : ''}>
                    <td className="mono faint">{r.rowNo}</td>
                    <td>
                      {r.status === 'ready' && <span className="tag mint">● ready</span>}
                      {r.status === 'duplicate' && (
                        <span className="tag amber" title={r.message ?? ''}>
                          ◆ duplicate · {DUP_REASON[r.duplicateReason ?? ''] ?? r.duplicateReason}
                        </span>
                      )}
                      {r.status === 'error' && <span className="tag coral">✗ {r.message}</span>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.date ? shortDate(r.date) : '—'}</td>
                    <td>
                      <span className="desc">{r.description ?? '—'}</span>
                    </td>
                    <td className="muted">{r.kind ? `${r.kind} · ${r.categoryName ?? ''}` : '—'}</td>
                    <td className={`amt ${r.amount !== null && r.amount > 0 ? 'pos' : ''}`}>
                      {r.amount !== null ? formatMoney(r.amount, r.currency ?? cur, { signed: true }) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="divider" />
          <div className="spread wrap" style={{ gap: 12 }}>
            <label className="check">
              <input
                type="checkbox"
                checked={skipDuplicates}
                onChange={(e) => setSkipDuplicates(e.target.checked)}
              />
              Skip rows that look like existing ledger entries (recommended). Rows already imported are always
              skipped.
            </label>
            <button
              type="button"
              className="btn primary"
              disabled={busy || preview.summary.ready === 0}
              onClick={commit}
              data-testid="import-commit"
            >
              {busy ? 'Posting…' : `Confirm & post ${preview.summary.ready} entries`}
            </button>
          </div>
          <p className="hint" style={{ marginBottom: 0 }}>
            The server re-checks every row on commit and posts the whole batch in one atomic transaction — all
            rows or none. Each row carries a stable key, so retrying can never double-post.
          </p>
        </section>
      )}

      {step === 3 && result && (
        <section className="panel bracket" aria-labelledby="s4-h" data-testid="import-result">
          <div className="panel-head">
            <span className="eyebrow" id="s4-h">
              4 · Done
            </span>
          </div>
          <h2 className="display" style={{ margin: '0 0 8px', fontSize: 30, fontWeight: 400 }}>
            {result.replayed ? 'Already imported' : `${result.posted} entries recorded`}
          </h2>
          <p className="muted" style={{ marginTop: 0 }}>
            {result.duplicates} duplicates skipped · {result.errors} error rows · {result.skipped} skipped.
            Batch <span className="mono">{result.batchId}</span>. An inspector has filed the batch at the
            Ledger Archive.
          </p>
          <div className="row wrap">
            {result.entryIds[0] && (
              <button type="button" className="btn" onClick={() => openEntry(result.entryIds[0]!)}>
                View first entry
              </button>
            )}
            <button type="button" className="btn primary" onClick={reset}>
              Import another file
            </button>
          </div>
        </section>
      )}

      <section className="panel" aria-labelledby="hist-h" style={{ marginTop: 16 }}>
        <div className="panel-head">
          <span className="eyebrow" id="hist-h">
            Import history
          </span>
        </div>
        {(history.data?.imports ?? []).length === 0 ? (
          <p className="faint">No imports in this space yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th>When</th>
                  <th>File</th>
                  <th>Account</th>
                  <th className="amt">Rows</th>
                  <th className="amt">Posted</th>
                  <th className="amt">Duplicates</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(history.data?.imports ?? []).map((b) => (
                  <tr key={b.id}>
                    <td className="mono faint" style={{ whiteSpace: 'nowrap' }}>
                      {b.createdAt.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td>{b.fileName}</td>
                    <td className="muted">{b.accountName}</td>
                    <td className="amt">{b.rowCount}</td>
                    <td className="amt">{b.postedCount}</td>
                    <td className="amt">{b.duplicateCount}</td>
                    <td>
                      {b.status === 'committed' ? (
                        <span className="tag mint">✓ committed</span>
                      ) : (
                        <span className="tag">↺ rolled back</span>
                      )}
                    </td>
                    <td>
                      {b.status === 'committed' && b.postedCount > 0 && (
                        <button
                          type="button"
                          className="btn sm danger"
                          onClick={() => rollback(b)}
                          data-testid="import-rollback"
                        >
                          Roll back
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
