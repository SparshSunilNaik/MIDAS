import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { DISTRICT_LABEL, type District, journeyForEvent } from '../../../src/core/city.ts';
import { runForecast } from '../../../src/core/forecast.ts';
import type { Operation } from '../../../src/core/ledger.ts';
import type { Selection } from '../../src/city/engine.ts';
import { cityStateFrom } from '../../src/city/state.ts';
import { LineChart, PairBars } from '../../src/components/Charts.tsx';
import { formatMoney, KIND_LABEL, monthLabel, parseAmount, pct, shortMonth } from '../../src/lib/format.ts';
import { CityStage, type CityStageHandle } from './CityStage.tsx';
import { accountRef, applyOperation, type DemoData, type DemoEntry, initialState, overviewOf } from './demo.ts';

const REPO = 'https://github.com/SparshSunilNaik/MIDAS';

function useMedia(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

function Glyph({ size = 18 }: { size?: number }) {
  return (
    <svg className="glyph" width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      <path fill="#E8C176" d="M7 1h2v1h1v1h1v1h1v1h1v1h1v4h-1v1h-1v1h-1v1h-1v1H9v1H7v-1H6v-1H5v-1H4v-1H3v-1H2V6h1V5h1V4h1V3h1V2h1z" />
      <path fill="#080B16" d="M7 5h2v1h1v4H9v1H7v-1H6V6h1z" />
      <path fill="#FFE3A3" d="M7 2h2v1H7z" />
    </svg>
  );
}

interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  title: string;
  body?: string;
}

export function App() {
  const [data, setData] = useState<DemoData>(() => initialState());
  const [selected, setSelected] = useState<Selection>(null);
  const [entry, setEntry] = useState<DemoEntry | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [tab, setTab] = useState<'activity' | 'inspect'>('activity');
  const city = useRef<CityStageHandle>(null);
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const mobile = useMedia('(max-width: 900px)');
  const cur = data.currency;
  const derived = useMemo(() => cityStateFrom(overviewOf(data), data.portfolio.unrealized > 0 ? 'up' : 'down'), [data]);

  const toast = (t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 5000);
  };

  useEffect(() => {
    if (selected) setTab('inspect');
  }, [selected]);

  function reset() {
    setData(initialState());
    setSelected(null);
    setEntry(null);
    setTab('activity');
    city.current?.reset();
    toast({ kind: 'info', title: 'Demo reset', body: 'Back to the original fictional data.' });
  }

  const describe = (d: string) => {
    const s = data.snapshot;
    switch (d as District) {
      case 'treasury':
        return `Liquid balance ${formatMoney(s.liquid, cur)} (fictional).`;
      case 'income':
        return `Income this month ${formatMoney(s.monthIncome, cur)} (fictional).`;
      case 'expenses':
        return `Spending this month ${formatMoney(s.monthExpense, cur)} (fictional).`;
      case 'savings':
        return `${data.goals.length} fictional savings goals.`;
      case 'debt':
        return `Liabilities ${formatMoney(s.liabilities, cur)} (fictional).`;
      default:
        return 'Part of the fictional showcase city.';
    }
  };

  const composer = <DemoComposer data={data} onSubmit={submit} compact={!mobile} />;

  function submit(op: Operation | null, err: string | null, display: { kind: string; fromId: string; toId: string; amountText: string }) {
    const from = accountRef(data, display.fromId);
    const to = accountRef(data, display.toId);
    const journey = from && to ? journeyForEvent({ type: 'entry.posted', payload: { kind: display.kind, from, to } }) : null;
    const handle = journey ? city.current?.dispatch(journey, { label: 'Pending', amountText: display.amountText }, true) : undefined;
    // simulate a commit round-trip so the truthful pending → delivered flow is visible
    window.setTimeout(() => {
      if (!op || err) {
        handle?.fail(err ?? 'Invalid input');
        toast({ kind: 'error', title: 'Not recorded (demo)', body: `${err ?? 'Invalid input'} Nothing changed.` });
        return false;
      }
      try {
        const r = applyOperation(data, op);
        setData(r.state);
        handle?.confirm({ label: `Demo · ${journey?.label ?? 'Recorded'}`, entryId: r.entry.id, eventId: r.event.id, description: r.entry.description });
        toast({ kind: 'success', title: `Demo ${KIND_LABEL[r.entry.kind]?.toLowerCase() ?? 'entry'} recorded`, body: `${r.entry.description} · ${formatMoney(r.entry.gross, cur)} — fictional, in this tab only.` });
      } catch (e) {
        handle?.fail((e as Error).message);
        toast({ kind: 'error', title: 'Not recorded (demo)', body: `${(e as Error).message} Nothing changed.` });
      }
    }, 420);
  }

  const activity = (
    <div className="activity" data-testid="activity">
      {data.events.map((e) => {
        const j = journeyForEvent(e);
        const demo = e.id.startsWith('demo_');
        const en = data.entries.find((x) => x.id === e.entryId);
        return (
          <button key={e.id} type="button" className="activity-item" onClick={() => en && setEntry(en)} disabled={!en} title={en ? 'Inspect the journal entry' : undefined}>
            <i className="dot" style={{ background: demo ? 'var(--violet)' : j ? 'var(--gold)' : 'var(--text-3)' }} aria-hidden="true" />
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {demo && <span className="tag violet" style={{ height: 18, marginRight: 6 }}>demo</span>}
              {(e.payload.description as string | undefined) ?? j?.label ?? e.type}
            </span>
            <span className="num faint" style={{ fontSize: 12 }}>
              {typeof e.payload.amount === 'number' ? formatMoney(e.payload.amount, cur) : ''}
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <div className="sc-banner" role="note">
        <span>
          <strong>MIDAS Showcase</strong> — fictional demonstration. Nothing is saved or sent; no bank connections.
        </span>
        <span className="row" style={{ gap: 6 }}>
          <a className="btn sm ghost" href={REPO} target="_blank" rel="noopener noreferrer">
            About MIDAS
          </a>
          <button type="button" className="btn sm" onClick={reset} data-testid="reset-demo">
            Reset demo
          </button>
        </span>
      </div>
      <header className="topbar sc-topbar">
        <a className="wordmark" href={REPO} aria-label="MIDAS on GitHub">
          <Glyph />
          <span>MIDAS</span>
        </a>
        <span className="faint hide-mobile" style={{ fontSize: 12.5 }}>
          A private, local-first finance ledger presented as a living pixel-art city.
        </span>
      </header>
      <main id="main">
        <section className="city-stage sc-stage" aria-label="Aurelia, the MIDAS showcase city">
          <CityStage ref={city} state={derived.state} reducedMotion={reduced} onSelect={setSelected} describe={describe} />
          <div className="hud hud-tl">
            <div className="row wrap" style={{ gap: 8 }}>
              <span className="eyebrow">MIDAS City · {monthLabel(data.month)}</span>
              <span className="tag violet">Showcase · fictional data</span>
            </div>
            <h1 className="city-title">
              {data.cityName}
              <em>.</em>
            </h1>
            <div className="stack" style={{ gap: 14, marginTop: 16 }}>
              <div className="figure">
                <span className="eyebrow plain">Net worth · book value</span>
                <span className="value xl num" data-testid="networth">
                  {formatMoney(data.snapshot.netWorth, cur)}
                </span>
              </div>
              <div className="hud-figures">
                <div className="figure">
                  <span className="eyebrow plain">Liquid</span>
                  <span className="value num" data-testid="liquid">
                    {formatMoney(data.snapshot.liquid, cur)}
                  </span>
                </div>
                <div className="figure">
                  <span className="eyebrow plain">In · {shortMonth(data.month)}</span>
                  <span className="value num pos" data-testid="month-in">
                    +{formatMoney(data.snapshot.monthIncome, cur)}
                  </span>
                </div>
                <div className="figure">
                  <span className="eyebrow plain">Out · {shortMonth(data.month)}</span>
                  <span className="value num" data-testid="month-out">
                    −{formatMoney(data.snapshot.monthExpense, cur)}
                  </span>
                </div>
              </div>
            </div>
          </div>
          {!mobile && (
            <>
              <div className="hud hud-tr">
                <div className="panel glass bracket">
                  <div className="panel-head">
                    <span className="eyebrow">Dispatch a demo courier</span>
                  </div>
                  {composer}
                </div>
              </div>
              <div className="hud hud-br">
                <div className="panel glass" style={{ padding: '12px 14px' }}>
                  <div className="seg" role="tablist" aria-label="City panel" style={{ marginBottom: 8 }}>
                    <button type="button" role="tab" aria-selected={tab === 'activity'} onClick={() => setTab('activity')}>
                      Courier activity
                    </button>
                    <button type="button" role="tab" aria-selected={tab === 'inspect'} onClick={() => setTab('inspect')} disabled={!selected}>
                      Inspector
                    </button>
                  </div>
                  {tab === 'activity' ? activity : <Inspector selected={selected} data={data} />}
                </div>
              </div>
            </>
          )}
        </section>

        <div className="below-city">
          <div className="page" style={{ paddingTop: 32 }}>
            {mobile && (
              <div className="stack" style={{ gap: 16, marginBottom: 16 }}>
                <section className="panel bracket" aria-label="Dispatch a demo courier">
                  <div className="eyebrow" style={{ marginBottom: 12 }}>
                    Dispatch a demo courier
                  </div>
                  {composer}
                </section>
                <section className="panel" aria-label="Courier activity">
                  <div className="eyebrow" style={{ marginBottom: 8 }}>
                    Courier activity
                  </div>
                  {activity}
                </section>
              </div>
            )}
            <div className="grid g3" style={{ alignItems: 'start' }}>
              <Scenario data={data} />
              <section className="panel" aria-labelledby="bud-h">
                <div className="eyebrow" id="bud-h" style={{ marginBottom: 12 }}>
                  Budgets · {monthLabel(data.month)}
                </div>
                <div className="stack" style={{ gap: 12 }}>
                  {data.budgets.map((b) => (
                    <div key={b.categoryId} data-testid="budget">
                      <div className="spread" style={{ fontSize: 13 }}>
                        <span>
                          {b.categoryName}{' '}
                          <span className={`status-glyph ${b.status === 'over' ? 'neg' : b.status === 'warning' ? 'goldtext' : 'pos'}`}>
                            {b.status === 'over' ? '▲ over' : b.status === 'warning' ? '◆ near' : '● ok'}
                          </span>
                        </span>
                        <span className="num muted">
                          {formatMoney(b.spent, cur, { compactZeros: true })} / {formatMoney(b.available, cur, { compactZeros: true })}
                        </span>
                      </div>
                      <div className={`bar ${b.status}`} style={{ marginTop: 5 }}>
                        <i style={{ width: `${Math.min(100, (b.ratioBp ?? 100) / 100)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
              <section className="panel span2" aria-labelledby="cf-h">
                <div className="eyebrow" id="cf-h" style={{ marginBottom: 12 }}>
                  Cash flow · last 12 months (fictional)
                </div>
                <PairBars
                  title="Monthly income versus spending (fictional)"
                  labels={data.flows.map((f) => shortMonth(f.month))}
                  a={{ name: 'Income', color: '#8FE0B6', values: data.flows.map((f) => f.income) }}
                  b={{ name: 'Spending', color: '#E8C176', values: data.flows.map((f) => f.expense) }}
                  currency={cur}
                />
              </section>
              <section className="panel" aria-labelledby="goal-h">
                <div className="eyebrow" id="goal-h" style={{ marginBottom: 12 }}>
                  Savings Garden
                </div>
                <div className="stack" style={{ gap: 12 }}>
                  {data.goals.map((g) => (
                    <div key={g.id}>
                      <div className="spread" style={{ fontSize: 13 }}>
                        <span>{g.name}</span>
                        <span className="num muted">{pct(g.progressBp)}</span>
                      </div>
                      <div className="bar" style={{ marginTop: 5 }}>
                        <i style={{ width: `${g.progressBp / 100}%`, background: g.stage === 'complete' ? 'var(--gold)' : 'var(--mint)' }} />
                      </div>
                      <div className="faint" style={{ fontSize: 11.5, marginTop: 4 }}>
                        <span className="num">{formatMoney(g.allocated, cur)}</span> of <span className="num">{formatMoney(g.target, cur)}</span> · {g.stage}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="hint" style={{ marginBottom: 0 }}>
                  Goals are earmarks of money already held — they never count twice in net worth.
                </p>
              </section>
              {data.report && (
                <section className="panel span2" aria-labelledby="ai-h">
                  <div className="spread" style={{ marginBottom: 10 }}>
                    <span className="eyebrow" id="ai-h">
                      Sample AI Council report
                    </span>
                    <span className="tag violet">Static demonstration · deterministic, no model</span>
                  </div>
                  <h2 className="display" style={{ fontSize: 26, fontWeight: 400, margin: '0 0 6px' }}>
                    {data.report.title}
                  </h2>
                  <p className="muted" style={{ marginTop: 0 }}>
                    {data.report.summary}
                  </p>
                  <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 8 }}>
                    {data.report.findings.map((f) => (
                      <li key={f.claim} style={{ fontSize: 13 }}>
                        <span className="status-glyph faint">{f.severity === 'warning' ? '▲' : f.severity === 'notice' ? '◆' : '●'} </span>
                        {f.claim}{' '}
                        {f.evidence[0] && <span className="mono faint">· {f.evidence[0].tool}</span>}
                      </li>
                    ))}
                  </ul>
                  <p className="hint" style={{ marginBottom: 0 }}>
                    {data.report.disclaimer}
                  </p>
                </section>
              )}
              <section className="panel bracket" aria-labelledby="run-h">
                <div className="eyebrow" id="run-h" style={{ marginBottom: 10 }}>
                  Run your own city
                </div>
                <p className="muted" style={{ marginTop: 0 }}>
                  The real MIDAS runs privately on your computer with a full double-entry ledger, imports, backups and the AI Council. Node.js 22.18+:
                </p>
                <pre className="mono sc-pre">{`git clone ${REPO}.git\ncd MIDAS\nnpm install\nnpm start`}</pre>
                <a className="btn primary" href={REPO} target="_blank" rel="noopener noreferrer">
                  View on GitHub
                </a>
              </section>
            </div>
            <p className="hint" style={{ marginTop: 28, textAlign: 'center' }}>
              {data.notice} Generated for {data.generatedFor}. Persona: {data.persona}.
            </p>
          </div>
        </div>
      </main>
      {entry && <EntryModal entry={entry} currency={cur} onClose={() => setEntry(null)} />}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <span aria-hidden="true" className="status-glyph" style={{ color: t.kind === 'error' ? 'var(--coral)' : t.kind === 'info' ? 'var(--cyan)' : 'var(--mint)' }}>
              {t.kind === 'error' ? '!' : t.kind === 'info' ? 'i' : '✓'}
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="t-title">{t.title}</div>
              {t.body && <div className="t-body">{t.body}</div>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Inspector({ selected, data }: { selected: Selection; data: DemoData }) {
  if (!selected) return <p className="faint">Select a building or courier.</p>;
  if (selected.kind === 'agent') return <p className="muted" style={{ fontSize: 13 }}>A courier carrying a fictional demo event. In the real app this links to the exact journal entry.</p>;
  if (selected.kind !== 'building') {
    return (
      <p className="muted" style={{ fontSize: 13 }}>
        {selected.kind === 'goal' ? 'A Savings Garden plot. It grows with the goal’s stored progress — see Savings Garden below.' : 'An ambient resident of Aurelia. Residents are decoration only and never represent financial events.'}
      </p>
    );
  }
  const d = selected.district;
  const cur = data.currency;
  const accts = data.snapshot.accounts.filter((a) => (d === 'treasury' ? a.type === 'asset' && a.subtype !== 'investment' : d === 'investments' ? a.subtype === 'investment' : d === 'debt' ? a.type === 'liability' : false));
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="inspector">
      <strong className="display" style={{ fontSize: 22, fontWeight: 400 }}>
        {DISTRICT_LABEL[d]}
      </strong>
      {accts.map((a) => (
        <div key={a.id} className="spread" style={{ fontSize: 13 }}>
          <span>{a.name}</span>
          <span className="num">{formatMoney(a.balance, a.currency)}</span>
        </div>
      ))}
      {d === 'expenses' &&
        data.budgets.slice(0, 5).map((b) => (
          <div key={b.categoryId} className="spread" style={{ fontSize: 13 }}>
            <span>{b.categoryName}</span>
            <span className="num">{pct(b.ratioBp)}</span>
          </div>
        ))}
      {d === 'savings' &&
        data.goals.map((g) => (
          <div key={g.id} className="spread" style={{ fontSize: 13 }}>
            <span>{g.name}</span>
            <span className="num">{pct(g.progressBp)}</span>
          </div>
        ))}
      {d === 'income' && <p className="muted" style={{ margin: 0, fontSize: 13 }}>Income this month: {formatMoney(data.snapshot.monthIncome, cur)}</p>}
      <p className="hint" style={{ margin: 0 }}>
        All figures are fictional.
      </p>
    </div>
  );
}

function EntryModal({ entry, currency, onClose }: { entry: DemoEntry; currency: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const dr = entry.lines.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
  const cr = entry.lines.filter((l) => l.amount < 0).reduce((s, l) => s - l.amount, 0);
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="sc-entry" style={{ padding: 22 }}>
        <div className="spread">
          <span className="eyebrow">{entry.demo ? 'Demo journal entry' : `Journal entry #${entry.seq}`} · fictional</span>
          <button ref={close} type="button" className="btn ghost icon" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <h2 id="sc-entry" className="display" style={{ fontSize: 28, fontWeight: 400, margin: '6px 0 12px' }}>
          {entry.description}
        </h2>
        <table className="ledger">
          <thead>
            <tr>
              <th>Account</th>
              <th className="amt">Debit</th>
              <th className="amt">Credit</th>
            </tr>
          </thead>
          <tbody>
            {entry.lines.map((l) => (
              <tr key={`${l.accountId}-${l.amount}`}>
                <td>
                  {l.accountName} <span className="faint">· {l.accountType}</span>
                </td>
                <td className="amt">{l.amount > 0 ? formatMoney(l.amount, currency) : ''}</td>
                <td className="amt">{l.amount < 0 ? formatMoney(-l.amount, currency) : ''}</td>
              </tr>
            ))}
            <tr>
              <td>
                <strong>Total</strong> <span className={dr === cr ? 'pos' : 'neg'}>{dr === cr ? '✓ balanced' : '✗'}</span>
              </td>
              <td className="amt">
                <strong>{formatMoney(dr, currency)}</strong>
              </td>
              <td className="amt">
                <strong>{formatMoney(cr, currency)}</strong>
              </td>
            </tr>
          </tbody>
        </table>
        <p className="hint" style={{ marginBottom: 0 }}>
          {KIND_LABEL[entry.kind] ?? entry.kind} · {entry.date}. Every MIDAS entry is double-entry: debits always equal credits.
        </p>
      </div>
    </>
  );
}

type DemoType = 'expense' | 'income' | 'refund' | 'transfer';

function DemoComposer({ data, onSubmit, compact }: { data: DemoData; compact: boolean; onSubmit: (op: Operation | null, err: string | null, d: { kind: string; fromId: string; toId: string; amountText: string }) => void }) {
  const [type, setType] = useState<DemoType>('expense');
  const [amount, setAmount] = useState('');
  const [desc, setDesc] = useState('');
  const money = data.accounts.filter((a) => a.type === 'asset' || a.type === 'liability');
  const cats = data.accounts.filter((a) => a.type === (type === 'income' ? 'income' : 'expense'));
  const counters = type === 'transfer' ? money : cats;
  const [acc, setAcc] = useState(() => money.find((a) => a.subtype === 'bank')?.id ?? money[0]?.id ?? '');
  const [ctr, setCtr] = useState('');
  const counter = counters.find((c) => c.id === ctr && c.id !== acc)?.id ?? counters.find((c) => c.id !== acc && /Dining|Salary|Shopping|Savings/.test(c.name))?.id ?? counters.find((c) => c.id !== acc)?.id ?? '';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    let minor = 0;
    let err: string | null = null;
    try {
      minor = parseAmount(amount, data.currency);
      if (minor <= 0) err = 'Amount must be greater than zero.';
    } catch (e2) {
      err = (e2 as Error).message;
    }
    if (!err && !desc.trim()) err = 'Add a short description.';
    setError(err);
    const base = { date: data.today, description: desc.trim() || 'Demo entry', amount: minor };
    const op: Operation | null = err
      ? null
      : type === 'transfer'
        ? { ...base, type: 'transfer', fromAccountId: acc, toAccountId: counter }
        : { ...base, type, accountId: acc, categoryId: counter };
    const fromId = type === 'income' || type === 'refund' ? counter : acc;
    const toId = type === 'income' || type === 'refund' ? acc : counter;
    setBusy(true);
    onSubmit(op, err, { kind: type, fromId, toId, amountText: err ? amount || '—' : formatMoney(minor, data.currency) });
    setTimeout(() => {
      setBusy(false);
      if (!err) {
        setAmount('');
        setDesc('');
      }
    }, 450);
  }

  return (
    <form onSubmit={submit} className="stack" style={{ gap: compact ? 10 : 14 }} aria-label="Record a fictional demo transaction" noValidate>
      <div className="seg" role="tablist" aria-label="Operation type" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
        {(['expense', 'income', 'refund', 'transfer'] as DemoType[]).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={type === t} onClick={() => setType(t)}>
            {KIND_LABEL[t]}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Amount ({data.currency}) · fictional</span>
        <input className="input amount" inputMode="decimal" autoComplete="off" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!error} data-testid="demo-amount" />
      </label>
      <div className="grid g2" style={{ gap: 10 }}>
        <label className="field">
          <span>{type === 'income' || type === 'refund' ? 'Into' : type === 'transfer' ? 'From' : 'Paid from'}</span>
          <select className="input" value={acc} onChange={(e) => setAcc(e.target.value)} data-testid="demo-account">
            {money.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{type === 'transfer' ? 'To' : 'Category'}</span>
          <select className="input" value={counter} onChange={(e) => setCtr(e.target.value)} data-testid="demo-counter">
            {counters
              .filter((c) => c.id !== acc)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span>Description</span>
        <input className="input" value={desc} maxLength={120} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Dinner — Neon Noodle Bar" data-testid="demo-desc" />
      </label>
      {error && (
        <div className="notice coral" role="alert" data-testid="demo-error">
          {error} Nothing was recorded.
        </div>
      )}
      <div className="spread">
        <span className="hint">Demo only — kept in this tab, never sent anywhere.</span>
        <button className="btn primary" type="submit" disabled={busy} data-testid="demo-submit">
          {busy ? 'Checking…' : 'Record'}
        </button>
      </div>
    </form>
  );
}

function Scenario({ data }: { data: DemoData }) {
  const [rent, setRent] = useState(15);
  const [lost, setLost] = useState(0);
  const [shock, setShock] = useState('0');
  const cur = data.currency;
  const baseline = useMemo(() => ({ ...data.baseline, startLiquid: data.snapshot.liquid, startNetWorth: data.snapshot.netWorth }), [data]);
  const rentId = baseline.baseExpenseByCategory.find((c) => c.name === 'Rent')?.id ?? null;
  let shockMinor = 0;
  let shockErr: string | null = null;
  try {
    shockMinor = shock.trim() ? parseAmount(shock, cur) : 0;
    if (shockMinor < 0) shockErr = 'Enter a positive amount';
  } catch (e) {
    shockErr = (e as Error).message;
  }
  const result = useMemo(() => {
    const base = runForecast(baseline, { name: 'Baseline', months: 12 });
    const alt = runForecast(baseline, {
      name: 'What if',
      months: 12,
      expenseChanges: rent !== 0 ? [{ categoryId: rentId, changeBp: rent * 100, fromMonthOffset: 0 }] : [],
      recurringChanges: lost > 0 ? [{ label: 'Lost income', monthlyAmount: -baseline.baseIncome, fromMonthOffset: 0, toMonthOffset: lost - 1 }] : [],
      oneTimeShocks: shockMinor > 0 && !shockErr ? [{ monthOffset: 2, amount: -shockMinor, label: 'One-time expense' }] : [],
    });
    return { base, alt };
  }, [baseline, rent, lost, shockMinor, shockErr, rentId]);
  const diff = result.alt.summary.endLiquid - result.base.summary.endLiquid;
  return (
    <section className="panel span2 bracket" aria-labelledby="sc-h" data-testid="scenario">
      <div className="spread" style={{ marginBottom: 12 }}>
        <span className="eyebrow" id="sc-h">
          Forecast Spire · what if?
        </span>
        <span className="tag violet">Hypothetical · not a prediction</span>
      </div>
      <div className="grid g3" style={{ gap: 12, marginBottom: 12 }}>
        <label className="field">
          <span>Rent change: {rent > 0 ? '+' : ''}{rent}%</span>
          <input type="range" min={-20} max={50} step={5} value={rent} onChange={(e) => setRent(Number(e.target.value))} data-testid="sc-rent" />
        </label>
        <label className="field">
          <span>Months without income: {lost}</span>
          <input type="range" min={0} max={6} step={1} value={lost} onChange={(e) => setLost(Number(e.target.value))} data-testid="sc-lost" />
        </label>
        <label className="field">
          <span>One-time expense in month 3 ({cur})</span>
          <input className="input" inputMode="decimal" value={shock} onChange={(e) => setShock(e.target.value)} aria-invalid={!!shockErr} data-testid="sc-shock" />
          {shockErr && <span className="error-text">{shockErr}</span>}
        </label>
      </div>
      <div className="row wrap" style={{ gap: 22, marginBottom: 8 }}>
        <div className="figure">
          <span className="eyebrow plain">End liquid · what if</span>
          <span className="value num" data-testid="sc-end">
            {formatMoney(result.alt.summary.endLiquid, cur)}
          </span>
        </div>
        <div className="figure">
          <span className="eyebrow plain">vs. baseline</span>
          <span className={`value num ${diff < 0 ? 'neg' : diff > 0 ? 'pos' : ''}`}>{formatMoney(diff, cur, { signed: true })}</span>
        </div>
        <div className="figure">
          <span className="eyebrow plain">Lowest liquid</span>
          <span className="value num">{formatMoney(result.alt.summary.minLiquid, cur)}</span>
        </div>
      </div>
      <LineChart
        title="Projected liquid balance: baseline versus what-if (hypothetical)"
        labels={result.alt.rows.map((r) => shortMonth(r.month))}
        series={[
          { name: 'Baseline', color: '#74DCEB', values: result.base.rows.map((r) => r.liquid), dashed: true },
          { name: 'What if', color: '#E8C176', values: result.alt.rows.map((r) => r.liquid), area: true },
        ]}
        band={{ low: result.alt.rows.map((r) => r.lowBand), high: result.alt.rows.map((r) => r.highBand), color: '#B8A3F0' }}
        currency={cur}
        height={200}
        zeroLine={result.alt.rows.some((r) => r.lowBand < 0)}
      />
      <p className="hint" style={{ marginBottom: 0 }}>
        Deterministic projection from 6 months of fictional history using the real MIDAS forecast engine. Shaded band: ±1σ·√t of historical spending — a heuristic, not a probability.
      </p>
    </section>
  );
}
