/**
 * Investment Observatory — a manual, off-ledger holdings tracker.
 * Prices are always user-entered; MIDAS never fetches market data, never estimates a missing
 * price and never places trades.
 */
import { type FormEvent, useState } from 'react';
import { LineChart } from '../components/Charts.tsx';
import { Money } from '../components/Money.tsx';
import { api, ApiError } from '../lib/api.ts';
import { checkAmount, formatMoney, pct, shortDate, shortMonth } from '../lib/format.ts';
import { invalidate, toast, useStore } from '../lib/store.ts';
import { useApi } from '../lib/useApi.ts';
import '../styles/portfolio.css';

interface Holding {
  id: string;
  name: string;
  symbol: string | null;
  assetClass: string;
  currency: string;
  archived: boolean;
  quantity: string;
  costBasis: number;
  avgCost: string | null;
  lastPrice: { price: string; date: string; source: string } | null;
  marketValue: number | null;
  unrealized: number | null;
  unrealizedBp: number | null;
  realized: number;
  status: 'priced' | 'unpriced' | 'closed';
  trades: { id: string; date: string; side: 'buy' | 'sell'; quantity: string; unitPrice: string; fees: number }[];
}

interface Summary {
  currency: string;
  asOf: string;
  marketValue: number;
  costBasisPriced: number;
  costBasisTotal: number;
  unrealized: number;
  unrealizedBp: number | null;
  realized: number;
  pricedCount: number;
  unpricedCount: number;
  allocation: { key: string; value: number; bp: number }[];
  otherCurrencyHoldings: { id: string; name: string; currency: string; marketValue: number | null }[];
  note: string;
}

interface PortfolioData {
  summary: Summary;
  holdings: Holding[];
  history: { month: string; value: number; costBasis: number; unrealized: number; unpricedHoldings: number }[];
  assetClasses: string[];
}

const CLASS_LABEL: Record<string, string> = {
  equity: 'Equity',
  mutual_fund: 'Mutual fund',
  etf: 'ETF',
  bond: 'Bonds',
  gold: 'Gold',
  crypto: 'Crypto',
  cash: 'Cash',
  real_estate: 'Real estate',
  other: 'Other',
};
const CLASS_COLOR: Record<string, string> = {
  equity: '#E8C176',
  mutual_fund: '#74DCEB',
  etf: '#B8A3F0',
  bond: '#8FE0B6',
  gold: '#FFE3A3',
  crypto: '#EF9B9B',
  cash: '#A8B5C9',
  real_estate: '#F0B45C',
  other: '#6F7D96',
};

const DECIMAL = /^\d+(\.\d{1,8})?$/;

function StatusTag({ h }: { h: Holding }) {
  if (h.status === 'unpriced')
    return (
      <span className="tag amber" title="No manual price recorded yet. MIDAS never estimates a value.">
        ◇ unpriced
      </span>
    );
  if (h.status === 'closed') return <span className="tag">closed</span>;
  return <span className="tag mint">● priced</span>;
}

export function PortfolioPage() {
  const [archived, setArchived] = useState(false);
  const { data, reload } = useApi<PortfolioData>(`/api/portfolio${archived ? '?archived=1' : ''}`, [archived]);
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const s = data?.summary;
  const cur = s?.currency ?? 'INR';
  const holdings = data?.holdings ?? [];
  const history = (data?.history ?? []).filter((h, i, arr) => h.value !== 0 || arr.slice(0, i).some((x) => x.value !== 0));

  return (
    <div className="page portfolio">
      <header className="page-head">
        <div>
          <span className="eyebrow">Investment Observatory</span>
          <h1 className="page-title" style={{ marginTop: 10 }}>
            Your <em>holdings</em>, at your prices.
          </h1>
          <p className="page-sub">A manual tracker for investments. You record buys, sells and prices; MIDAS computes cost basis, gains and allocation exactly.</p>
        </div>
        <div className="row wrap">
          <label className="check">
            <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
            Show archived
          </label>
          <button type="button" className="btn primary" onClick={() => setCreating(true)} data-testid="holding-new">
            + Add holding
          </button>
        </div>
      </header>

      <div className="notice pf-notice" role="note">
        <span aria-hidden="true">◇</span>
        <span>
          <strong>Manual prices only.</strong> No live market data, no broker connection, no trades placed. Holdings are an off-ledger tracker — don’t also record the same investments as ledger asset balances, or they will be counted twice. Educational analysis, not investment advice.
        </span>
      </div>

      {creating && (
        <CreateHolding
          classes={data?.assetClasses ?? Object.keys(CLASS_LABEL)}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setOpen(id);
            reload();
          }}
        />
      )}

      {s && (
        <section className="panel bracket pf-summary" aria-labelledby="pf-sum-h">
          <span className="eyebrow" id="pf-sum-h">
            Valuation · {shortDate(s.asOf)} · manual prices
          </span>
          <div className="pf-figures">
            <div className="figure">
              <span className="eyebrow plain">Market value</span>
              <Money minor={s.marketValue} currency={cur} className="value xl" />
            </div>
            <div className="figure">
              <span className="eyebrow plain">Cost basis (priced)</span>
              <Money minor={s.costBasisPriced} currency={cur} className="value" />
            </div>
            <div className="figure">
              <span className="eyebrow plain">Unrealized</span>
              <span className={`value num ${s.unrealized > 0 ? 'pos' : s.unrealized < 0 ? 'neg' : ''}`}>
                {formatMoney(s.unrealized, cur, { signed: true })}
              </span>
              <span className="hint num">{s.unrealizedBp === null ? '—' : `${s.unrealizedBp > 0 ? '+' : ''}${pct(s.unrealizedBp, 2)}`}</span>
            </div>
            <div className="figure">
              <span className="eyebrow plain">Realized</span>
              <span className="value num">{formatMoney(s.realized, cur, { signed: true })}</span>
            </div>
            <div className="figure">
              <span className="eyebrow plain">Holdings</span>
              <span className="value num">{s.pricedCount}</span>
              <span className="hint">{s.unpricedCount ? `+ ${s.unpricedCount} unpriced (excluded)` : 'all priced'}</span>
            </div>
          </div>
          {s.otherCurrencyHoldings.length > 0 && (
            <p className="hint" style={{ marginBottom: 0 }}>
              {s.otherCurrencyHoldings.length} holding(s) in other currencies are listed but not added to the {cur} total — MIDAS never converts currencies silently.
            </p>
          )}
        </section>
      )}

      {s && holdings.length > 0 && (
        <div className="pf-grid">
          <section className="panel" aria-labelledby="pf-alloc-h">
            <span className="eyebrow" id="pf-alloc-h">
              Allocation by asset class
            </span>
            {s.allocation.length === 0 ? (
              <p className="faint">Record a price to see allocation.</p>
            ) : (
              <>
                <div className="pf-allocbar" role="img" aria-label={s.allocation.map((a) => `${CLASS_LABEL[a.key] ?? a.key} ${pct(a.bp, 1)}`).join(', ')}>
                  {s.allocation.map((a) => (
                    <i key={a.key} style={{ width: `${a.bp / 100}%`, background: CLASS_COLOR[a.key] ?? '#6F7D96' }} />
                  ))}
                </div>
                <div className="stack" style={{ gap: 9, marginTop: 14 }}>
                  {s.allocation.map((a) => (
                    <div key={a.key} className="spread" style={{ fontSize: 13 }}>
                      <span className="row" style={{ gap: 9 }}>
                        <i className="pf-dot" style={{ background: CLASS_COLOR[a.key] ?? '#6F7D96' }} aria-hidden="true" />
                        {CLASS_LABEL[a.key] ?? a.key}
                      </span>
                      <span className="row num" style={{ gap: 14 }}>
                        <span className="muted">{formatMoney(a.value, cur)}</span>
                        <strong style={{ minWidth: 54, textAlign: 'right', fontWeight: 500 }}>{pct(a.bp, 1)}</strong>
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
          <section className="panel" aria-labelledby="pf-hist-h">
            <span className="eyebrow" id="pf-hist-h">
              Month-end value · last 12 months
            </span>
            {history.length < 2 ? (
              <p className="faint">Valuation history appears after prices exist for at least two month-ends.</p>
            ) : (
              <div style={{ marginTop: 12 }}>
                <LineChart
                  title="Portfolio month-end market value and cost basis"
                  labels={history.map((h) => shortMonth(h.month))}
                  currency={cur}
                  height={200}
                  series={[
                    { name: 'Market value', color: '#E8C176', values: history.map((h) => h.value), area: true },
                    { name: 'Cost basis', color: '#A8B5C9', values: history.map((h) => h.costBasis), dashed: true },
                  ]}
                />
                {history.some((h) => h.unpricedHoldings > 0) && <p className="hint">Months with unpriced holdings exclude them rather than estimate.</p>}
              </div>
            )}
          </section>
        </div>
      )}

      <section className="panel pf-table" aria-labelledby="pf-h-h">
        <div className="panel-head">
          <span className="eyebrow" id="pf-h-h">
            Holdings
          </span>
          <span className="hint">Average-cost method · values at last manual price on or before today</span>
        </div>
        {data && holdings.length === 0 ? (
          <div className="empty">
            <div className="display">The observatory is dark.</div>
            <p>Add a holding, record a buy, then enter a price you looked up yourself.</p>
            <button type="button" className="btn primary" onClick={() => setCreating(true)}>
              + Add your first holding
            </button>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Holding</th>
                  <th className="hide-mobile">Class</th>
                  <th className="amt">Quantity</th>
                  <th className="amt hide-mobile">Avg cost</th>
                  <th className="amt">Last price</th>
                  <th className="amt">Value</th>
                  <th className="amt">Unrealized</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {holdings.map((h) => (
                  <HoldingRows key={h.id} h={h} open={open === h.id} onToggle={() => setOpen(open === h.id ? null : h.id)} onChanged={reload} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function HoldingRows({ h, open, onToggle, onChanged }: { h: Holding; open: boolean; onToggle: () => void; onChanged: () => void }) {
  return (
    <>
      <tr className={`clickable ${h.archived ? 'reversed' : ''}`} onClick={onToggle} aria-expanded={open}>
        <td>
          <button type="button" className="pf-name" onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }} aria-expanded={open} aria-controls={`hp-${h.id}`}>
            <span>{h.name}</span>
            {h.symbol && <span className="mono faint">{h.symbol}</span>}
          </button>
        </td>
        <td className="hide-mobile">
          <span className="row" style={{ gap: 7 }}>
            <i className="pf-dot" style={{ background: CLASS_COLOR[h.assetClass] ?? '#6F7D96' }} aria-hidden="true" />
            {CLASS_LABEL[h.assetClass] ?? h.assetClass}
          </span>
        </td>
        <td className="amt">{h.quantity}</td>
        <td className="amt hide-mobile" title={h.avgCost ? `Exact: ${h.avgCost}` : undefined}>
          {h.avgCost ? Number(h.avgCost).toFixed(2) : '—'}
        </td>
        <td className="amt">
          {h.lastPrice ? (
            <span className="stack" style={{ gap: 0, alignItems: 'flex-end' }}>
              <span>{h.lastPrice.price}</span>
              <span className="faint" style={{ fontSize: 11 }}>
                {shortDate(h.lastPrice.date)} · {h.lastPrice.source}
              </span>
            </span>
          ) : (
            <span className="faint">none</span>
          )}
        </td>
        <td className="amt">{h.marketValue === null ? <span className="faint">—</span> : formatMoney(h.marketValue, h.currency)}</td>
        <td className={`amt ${h.unrealized === null ? '' : h.unrealized > 0 ? 'pos' : h.unrealized < 0 ? 'neg' : ''}`}>
          {h.unrealized === null ? (
            <span className="faint">—</span>
          ) : (
            <span className="stack" style={{ gap: 0, alignItems: 'flex-end' }}>
              <span>{formatMoney(h.unrealized, h.currency, { signed: true })}</span>
              {h.unrealizedBp !== null && (
                <span style={{ fontSize: 11 }}>
                  {h.unrealizedBp > 0 ? '+' : ''}
                  {pct(h.unrealizedBp, 2)}
                </span>
              )}
            </span>
          )}
        </td>
        <td>
          <StatusTag h={h} />
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={8} className="pf-panel-cell" id={`hp-${h.id}`}>
            <HoldingPanel h={h} onChanged={onChanged} />
          </td>
        </tr>
      )}
    </>
  );
}

function HoldingPanel({ h, onChanged }: { h: Holding; onChanged: () => void }) {
  const today = useStore((s) => s.auth.today);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState('');
  const [fees, setFees] = useState('');
  const [tdate, setTdate] = useState(today);
  const [price, setPrice] = useState('');
  const [pdate, setPdate] = useState(today);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function trade(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!DECIMAL.test(qty.trim()) || Number(qty) === 0) return setErr('Quantity: a positive number with up to 8 decimals');
    if (!DECIMAL.test(unit.trim())) return setErr('Unit price: a number with up to 8 decimals');
    if (fees.trim()) {
      const fe = checkAmount(fees, h.currency);
      if (fe && fe !== 'Amount must be greater than zero') return setErr(`Fees: ${fe}`);
    }
    setBusy(true);
    try {
      await api.post(`/api/portfolio/holdings/${h.id}/trades`, { date: tdate, side, quantity: qty.trim(), unitPrice: unit.trim(), fees: fees.trim() || null });
      toast({ kind: 'success', title: `${side === 'buy' ? 'Buy' : 'Sell'} recorded in the tracker`, body: 'No order was placed anywhere.' });
      setQty('');
      setUnit('');
      setFees('');
      onChanged();
      invalidate();
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Could not record trade');
    } finally {
      setBusy(false);
    }
  }

  async function addPrice(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!DECIMAL.test(price.trim())) return setErr('Price: a number with up to 8 decimals');
    setBusy(true);
    try {
      await api.post(`/api/portfolio/holdings/${h.id}/prices`, { date: pdate, unitPrice: price.trim() });
      toast({ kind: 'success', title: 'Manual price recorded', body: `${h.name} @ ${price.trim()} on ${shortDate(pdate)}` });
      setPrice('');
      onChanged();
      invalidate();
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Could not record price');
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    try {
      await api.patch(`/api/portfolio/holdings/${h.id}`, { archived: !h.archived });
      onChanged();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  return (
    <div className="pf-detail">
      <div className="pf-forms">
        <form className="stack" onSubmit={trade} aria-label={`Record a trade for ${h.name}`}>
          <div className="spread">
            <span className="eyebrow">Record a trade</span>
            <div className="seg" role="toolbar" aria-label="Trade side">
              {(['buy', 'sell'] as const).map((x) => (
                <button key={x} type="button" aria-pressed={side === x} onClick={() => setSide(x)}>
                  {x === 'buy' ? 'Buy' : 'Sell'}
                </button>
              ))}
            </div>
          </div>
          <div className="pf-fields">
            <label className="field">
              <span>Quantity</span>
              <input className="input num" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} data-testid="trade-qty" />
            </label>
            <label className="field">
              <span>Unit price ({h.currency})</span>
              <input className="input num" inputMode="decimal" value={unit} onChange={(e) => setUnit(e.target.value)} data-testid="trade-price" />
            </label>
            <label className="field">
              <span>Fees</span>
              <input className="input num" inputMode="decimal" value={fees} placeholder="0.00" onChange={(e) => setFees(e.target.value)} />
            </label>
            <label className="field">
              <span>Date</span>
              <input className="input" type="date" value={tdate} onChange={(e) => setTdate(e.target.value)} />
            </label>
          </div>
          <button type="submit" className="btn" disabled={busy} data-testid="trade-submit" style={{ alignSelf: 'flex-end' }}>
            Record {side}
          </button>
        </form>
        <form className="stack" onSubmit={addPrice} aria-label={`Record a manual price for ${h.name}`}>
          <span className="eyebrow">Record a manual price</span>
          <div className="pf-fields two">
            <label className="field">
              <span>Unit price ({h.currency})</span>
              <input className="input num" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} data-testid="price-input" />
            </label>
            <label className="field">
              <span>As of</span>
              <input className="input" type="date" value={pdate} onChange={(e) => setPdate(e.target.value)} />
            </label>
          </div>
          <span className="hint">A price you looked up yourself. MIDAS stores it with source “manual”.</span>
          <button type="submit" className="btn" disabled={busy} data-testid="price-submit" style={{ alignSelf: 'flex-end' }}>
            Save price
          </button>
        </form>
      </div>
      {err && (
        <div className="notice coral" role="alert" style={{ marginTop: 12 }}>
          {err}
        </div>
      )}
      <div className="spread" style={{ marginTop: 16 }}>
        <span className="eyebrow plain">
          Trades ({h.trades.length}) · realized {formatMoney(h.realized, h.currency, { signed: true })} · cost basis {formatMoney(h.costBasis, h.currency)}
        </span>
        <button type="button" className="btn sm ghost" onClick={archive}>
          {h.archived ? 'Unarchive' : 'Archive'}
        </button>
      </div>
      {h.trades.length > 0 && (
        <div className="table-wrap">
          <table className="ledger pf-trades">
            <thead>
              <tr>
                <th>Date</th>
                <th>Side</th>
                <th className="amt">Quantity</th>
                <th className="amt">Unit price</th>
                <th className="amt">Fees</th>
              </tr>
            </thead>
            <tbody>
              {[...h.trades].reverse().map((t) => (
                <tr key={t.id}>
                  <td>{shortDate(t.date)}</td>
                  <td>
                    <span className={`tag ${t.side === 'buy' ? 'cyan' : 'gold'}`}>{t.side}</span>
                  </td>
                  <td className="amt">{t.quantity}</td>
                  <td className="amt">{t.unitPrice}</td>
                  <td className="amt">{formatMoney(t.fees, h.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CreateHolding({ classes, onClose, onCreated }: { classes: string[]; onClose: () => void; onCreated: (id: string) => void }) {
  const base = useStore((s) => s.auth.spaces.find((x) => x.id === s.auth.activeSpace)?.baseCurrency ?? 'INR');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [cls, setCls] = useState(classes[0] ?? 'equity');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setErr('Name is required');
    setBusy(true);
    try {
      const r = await api.post<{ holding: Holding }>('/api/portfolio/holdings', { name: name.trim(), symbol: symbol.trim() || null, assetClass: cls, currency: base });
      toast({ kind: 'success', title: 'Holding added', body: 'Record a buy and a manual price to value it.' });
      onCreated(r.holding.id);
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Could not create holding');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="panel bracket pf-create" onSubmit={submit} aria-labelledby="pf-new-h">
      <div className="panel-head">
        <span className="eyebrow" id="pf-new-h">
          New holding
        </span>
        <button type="button" className="btn sm ghost icon" aria-label="Close new holding form" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="pf-fields">
        <label className="field">
          <span>Name</span>
          <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Broad market index fund" data-testid="holding-name" />
        </label>
        <label className="field">
          <span>Symbol (optional)</span>
          <input className="input mono" value={symbol} maxLength={20} onChange={(e) => setSymbol(e.target.value)} data-testid="holding-symbol" />
        </label>
        <label className="field">
          <span>Asset class</span>
          <select className="input" value={cls} onChange={(e) => setCls(e.target.value)} data-testid="holding-class">
            {classes.map((c) => (
              <option key={c} value={c}>
                {CLASS_LABEL[c] ?? c}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Currency</span>
          <input className="input" value={base} readOnly aria-readonly="true" />
        </label>
      </div>
      {err && (
        <div className="notice coral" role="alert" style={{ marginTop: 10 }}>
          {err}
        </div>
      )}
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button type="submit" className="btn primary" disabled={busy} data-testid="holding-create">
          Add holding
        </button>
      </div>
    </form>
  );
}
