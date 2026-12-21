import { useEffect, useMemo, useState } from 'react';
import { DISTRICT_LABEL, type District, journeyForEvent } from '../../../src/core/city.ts';
import { onEvent, playEvent } from '../city/bus.ts';
import { CityView, followAgent } from '../city/CityView.tsx';
import type { Selection } from '../city/engine.ts';
import { cityStateFrom } from '../city/state.ts';
import { DEFAULT_STATE } from '../city/world.ts';
import { PairBars } from '../components/Charts.tsx';
import { Composer } from '../components/Composer.tsx';
import { Money } from '../components/Money.tsx';
import { api } from '../lib/api.ts';
import { dayMonth, formatMoney, monthLabel, pct, shortMonth, SUBTYPE_LABEL, timeAgo } from '../lib/format.ts';
import { Link, navigate } from '../lib/router.tsx';
import { invalidate, openEntry, setPrefs, toast, useStore } from '../lib/store.ts';
import type { DomainEvent, Overview } from '../lib/types.ts';
import { useApi } from '../lib/useApi.ts';

const EVENT_COLOR: Record<string, string> = {
  courier: 'var(--gold)',
  archivist: '#6F9BE8',
  gardener: 'var(--mint)',
  analyst: 'var(--violet)',
  inspector: 'var(--amber)',
  researcher: '#D5DCE8',
};

function eventTitle(e: DomainEvent) {
  return (e.payload.description as string | undefined) ?? journeyForEvent(e)?.label ?? e.type;
}

export function CityPage() {
  const { data: o } = useApi<Overview>('/api/overview');
  const { data: pf } = useApi<{ summary: { totalValue?: number; unrealized?: number | null } }>('/api/portfolio');
  const [selected, setSelected] = useState<Selection>(null);
  const [live, setLive] = useState<DomainEvent[]>([]);
  const [tab, setTab] = useState<'activity' | 'inspect'>('activity');
  const auth = useStore((s) => s.auth);
  const collapsed = useStore((s) => s.prefs.composerCollapsed);

  useEffect(() => onEvent((e) => setLive((l) => [e, ...l.filter((x) => x.id !== e.id)].slice(0, 30))), []);
  useEffect(() => {
    if (selected) setTab('inspect');
  }, [selected]);

  const trend = (() => {
    const u = (pf?.summary as { unrealized?: number | null } | undefined)?.unrealized;
    return typeof u === 'number' ? (u > 0 ? 'up' : u < 0 ? 'down' : 'flat') : 'none';
  })() as 'up' | 'down' | 'flat' | 'none';
  const derived = useMemo(() => (o ? cityStateFrom(o, trend) : null), [o, trend]);
  const state = derived?.state ?? DEFAULT_STATE;
  const cur = o?.snapshot.currency ?? 'INR';
  const events = useMemo(() => {
    const merged = [...live, ...(o?.recentEvents ?? [])];
    const seen = new Set<string>();
    return merged.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true))).slice(0, 24);
  }, [live, o]);

  const describe = (d: District): string => {
    if (!o || !derived) return '';
    const s = o.snapshot;
    switch (d) {
      case 'treasury':
        return `Liquid balance ${formatMoney(s.liquid, cur)}.`;
      case 'income':
        return `Income this month ${formatMoney(s.monthIncome, cur)}.`;
      case 'expenses':
        return `Spending this month ${formatMoney(s.monthExpense, cur)}; ${o.budgets.filter((b) => b.status === 'over').length} budgets over.`;
      case 'savings':
        return `${o.goals.length} savings goals.`;
      case 'investments':
        return `Investment accounts ${formatMoney(s.investments, cur)}.`;
      case 'debt':
        return `Liabilities ${formatMoney(s.liabilities, cur)}.`;
      case 'archive':
        return `${o.latestSeq} recorded events; integrity ${o.integrity.ok ? 'verified' : 'has problems'}.`;
      case 'forecast':
        return 'Scenario planning and projections.';
      case 'council':
        return 'AI Council: deterministic analyst and optional local models.';
    }
  };

  async function replay(e: DomainEvent) {
    const h = playEvent(e, { replay: true });
    followAgent(h.id);
    toast({ kind: 'info', title: 'Replay', body: 'Visual replay of a recorded event. Nothing is posted again.' }, 3000);
  }

  return (
    <>
      <section className="city-stage" aria-label="MIDAS City">
        <CityView state={state} selected={selected} onSelect={setSelected} describe={describe} />
        <div className="hud hud-tl">
          <div className="row wrap" style={{ gap: 8 }}>
            <span className="eyebrow">MIDAS City · {o ? monthLabel(o.snapshot.month) : '—'}</span>
            {o?.showcase && (
              <span className="tag violet" title="Everything in the showcase is synthetic and fictional">
                Showcase · fictional data
              </span>
            )}
          </div>
          <h1 className="city-title">
            {o?.cityName ?? 'MIDAS'}
            <em>.</em>
          </h1>
          {o && (
            <div className="stack" style={{ gap: 14, marginTop: 16 }}>
              <div className="figure">
                <span className="eyebrow plain">Net worth · book value</span>
                <span className="value xl num" data-testid="networth">
                  {formatMoney(o.snapshot.netWorth, cur)}
                </span>
              </div>
              <div className="hud-figures">
                <div className="figure">
                  <span className="eyebrow plain">Liquid</span>
                  <Money minor={o.snapshot.liquid} currency={cur} className="value" />
                </div>
                <div className="figure">
                  <span className="eyebrow plain">In · {shortMonth(o.snapshot.month)}</span>
                  <span className="value num pos">+{formatMoney(o.snapshot.monthIncome, cur)}</span>
                </div>
                <div className="figure">
                  <span className="eyebrow plain">Out · {shortMonth(o.snapshot.month)}</span>
                  <span className="value num">−{formatMoney(o.snapshot.monthExpense, cur)}</span>
                </div>
              </div>
              {!o.integrity.ok && (
                <div className="notice coral" role="alert">
                  Ledger integrity check reported problems. Open Settings → Integrity.
                </div>
              )}
            </div>
          )}
        </div>
        <div className="hud hud-tr">
          <div className="panel glass bracket" style={collapsed ? { padding: '10px 14px' } : undefined}>
            <div className="panel-head" style={collapsed ? { margin: 0 } : undefined}>
              <span className="eyebrow">Dispatch a courier</span>
              <div className="row" style={{ gap: 2 }}>
                {!collapsed && (
                  <button type="button" className="btn sm ghost" onClick={() => navigate('/ledger')}>
                    Ledger →
                  </button>
                )}
                <button type="button" className="btn sm ghost icon" aria-expanded={!collapsed} aria-label={collapsed ? 'Expand courier dispatch' : 'Collapse courier dispatch'} onClick={() => setPrefs({ composerCollapsed: !collapsed })}>
                  {collapsed ? '+' : '–'}
                </button>
              </div>
            </div>
            {!collapsed && <Composer compact />}
          </div>
        </div>
        <div className="hud hud-br">
          <div className="panel glass" style={{ padding: '12px 14px' }}>
            <div className="spread" style={{ marginBottom: 8 }}>
              <div className="seg" role="tablist" aria-label="City panel">
                <button type="button" role="tab" aria-selected={tab === 'activity'} onClick={() => setTab('activity')}>
                  Courier activity
                </button>
                <button type="button" role="tab" aria-selected={tab === 'inspect'} onClick={() => setTab('inspect')} disabled={!selected}>
                  Inspector
                </button>
              </div>
            </div>
            {tab === 'activity' ? (
              <div className="activity" data-testid="activity">
                {events.length === 0 && <p className="faint" style={{ margin: 8 }}>No events yet. Record something to send the first courier.</p>}
                {events.map((e) => {
                  const j = journeyForEvent(e);
                  return (
                    <div key={e.id} className="row" style={{ gap: 4 }}>
                      <button type="button" className="activity-item" onClick={() => (e.entryId ? openEntry(e.entryId) : replay(e))} title={e.entryId ? 'Open journal entry' : 'Replay'}>
                        <i className="dot" style={{ background: j ? EVENT_COLOR[j.agent] : 'var(--text-3)' }} aria-hidden="true" />
                        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {eventTitle(e)}
                          <span className="faint" style={{ marginLeft: 6, fontSize: 11 }}>
                            {timeAgo(e.at)}
                          </span>
                        </span>
                        <span className="num faint" style={{ fontSize: 12 }}>
                          {typeof e.payload.amount === 'number' && e.payload.currency ? formatMoney(e.payload.amount, e.payload.currency as string) : ''}
                        </span>
                      </button>
                      {j && (
                        <button type="button" className="btn sm ghost icon" aria-label={`Replay courier for ${eventTitle(e)}`} onClick={() => replay(e)}>
                          ↻
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <Inspector selected={selected} overview={o} explain={derived?.explain} onClose={() => {
                setSelected(null);
                setTab('activity');
              }} />
            )}
          </div>
        </div>
      </section>

      <div className="below-city">
        <div className="page" style={{ paddingTop: 32 }}>
          {o && <BelowCity o={o} today={auth.today} />}
        </div>
      </div>
    </>
  );
}

function Inspector({ selected, overview: o, explain, onClose }: { selected: Selection; overview: Overview | null; explain?: { runwayMonths: number | null; avgExpense: number; avgIncome: number }; onClose: () => void }) {
  if (!selected || !o) return <p className="faint">Select a building or courier in the city.</p>;
  const cur = o.snapshot.currency;
  if (selected.kind === 'agent') {
    return <AgentInspector id={selected.id} onClose={onClose} />;
  }
  const d = selected.district;
  const accounts = o.snapshot.accounts.filter((a) =>
    d === 'treasury' ? a.type === 'asset' && a.subtype !== 'investment' : d === 'investments' ? a.subtype === 'investment' : d === 'debt' ? a.type === 'liability' : false,
  );
  return (
    <div className="stack" style={{ gap: 10 }} data-testid="inspector">
      <div className="spread">
        <strong className="display" style={{ fontSize: 22, fontWeight: 400 }}>
          {DISTRICT_LABEL[d]}
        </strong>
        <button type="button" className="btn sm ghost icon" aria-label="Close inspector" onClick={onClose}>
          ×
        </button>
      </div>
      {accounts.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          {accounts.map((a) => (
            <div key={a.id} className="spread" style={{ fontSize: 13 }}>
              <span>
                {a.name} <span className="faint">· {SUBTYPE_LABEL[a.subtype] ?? a.subtype}</span>
              </span>
              <Money minor={a.balance} currency={a.currency} />
            </div>
          ))}
        </div>
      )}
      {d === 'treasury' && explain?.runwayMonths !== null && explain && (
        <p className="hint" style={{ margin: 0 }}>
          Gold stacks reflect liquid runway: {explain.runwayMonths?.toFixed(1)} months of average monthly spending ({formatMoney(explain.avgExpense, cur)}).
        </p>
      )}
      {d === 'income' && (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          This month <Money minor={o.snapshot.monthIncome} currency={cur} /> vs. 6-month average <Money minor={explain?.avgIncome ?? 0} currency={cur} />. Lit floors show the ratio.
        </p>
      )}
      {d === 'expenses' &&
        o.budgets.slice(0, 5).map((b) => (
          <div key={b.categoryId} style={{ fontSize: 13 }}>
            <div className="spread">
              <span>{b.categoryName}</span>
              <span className="num">
                {formatMoney(b.spent, b.currency)} / {formatMoney(b.available, b.currency, { compactZeros: true })}
              </span>
            </div>
            <div className={`bar ${b.status}`} style={{ marginTop: 4 }}>
              <i style={{ width: `${Math.min(100, (b.ratioBp ?? 100) / 100)}%` }} />
            </div>
          </div>
        ))}
      {d === 'savings' &&
        o.goals.map((g) => (
          <div key={g.id} className="spread" style={{ fontSize: 13 }}>
            <span>
              {g.name} <span className="faint">· {g.stage}</span>
            </span>
            <span className="num">{pct(g.progressBp)}</span>
          </div>
        ))}
      {d === 'archive' && (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {o.latestSeq} domain events recorded. Integrity: <strong className={o.integrity.ok ? 'pos' : 'neg'}>{o.integrity.ok ? '✓ every entry balances' : '✗ problems found'}</strong>
        </p>
      )}
      <div className="row wrap">
        {(['treasury', 'debt', 'archive', 'income', 'expenses'] as District[]).includes(d) && (
          <Link to="/ledger" className="btn sm">
            Open ledger
          </Link>
        )}
        {d === 'expenses' && (
          <Link to="/budgets" className="btn sm">
            Budgets
          </Link>
        )}
        {d === 'savings' && (
          <Link to="/goals" className="btn sm">
            Savings goals
          </Link>
        )}
        {d === 'investments' && (
          <Link to="/portfolio" className="btn sm">
            Portfolio
          </Link>
        )}
        {d === 'forecast' && (
          <Link to="/forecasts" className="btn sm">
            Forecasts
          </Link>
        )}
        {d === 'council' && (
          <Link to="/council" className="btn sm">
            Enter the Council
          </Link>
        )}
      </div>
    </div>
  );
}

function AgentInspector({ id, onClose }: { id: string; onClose: () => void }) {
  const e = (window as unknown as { __midasCity?: { agent: (id: string) => import('../city/engine.ts').Agent | null } }).__midasCity;
  const a = e?.agent(id);
  if (!a) return <p className="faint">That courier has finished its journey.</p>;
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="agent-inspector">
      <div className="spread">
        <strong>{a.label}</strong>
        <button type="button" className="btn sm ghost icon" aria-label="Close inspector" onClick={onClose}>
          ×
        </button>
      </div>
      <dl className="kv" style={{ gridTemplateColumns: '90px 1fr' }}>
        <dt>Agent</dt>
        <dd>{a.kind}</dd>
        <dt>Route</dt>
        <dd>
          {DISTRICT_LABEL[a.journey.from]} → {DISTRICT_LABEL[a.journey.to]}
        </dd>
        <dt>Status</dt>
        <dd>{a.phase === 'waiting' ? 'Waiting for ledger confirmation' : a.phase === 'failing' ? `Failed — ${a.failMessage}` : a.replay ? 'Replay (visual only)' : 'Delivering a committed event'}</dd>
        {a.amountText && (
          <>
            <dt>Amount</dt>
            <dd className="num">{a.amountText}</dd>
          </>
        )}
        {a.eventId && (
          <>
            <dt>Event</dt>
            <dd className="mono">{a.eventId}</dd>
          </>
        )}
      </dl>
      <div className="row">
        {a.entryId && (
          <button type="button" className="btn sm primary" onClick={() => openEntry(a.entryId!)}>
            Open journal entry
          </button>
        )}
        <button type="button" className="btn sm" onClick={() => followAgent(a.id)}>
          Follow
        </button>
      </div>
    </div>
  );
}

function BelowCity({ o, today }: { o: Overview; today: string }) {
  const cur = o.snapshot.currency;
  async function settle(id: string, dueDate: string, action: 'post' | 'skip') {
    try {
      const r = await api.post<{ status: string; event: DomainEvent | null; replayed: boolean }>(`/api/recurring/${id}/settle`, { dueDate, action });
      if (r.event) playEvent(r.event);
      toast({ kind: 'success', title: action === 'post' ? (r.replayed ? 'Already posted' : 'Scheduled item posted') : 'Occurrence skipped' });
      invalidate();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not settle', body: (e as Error).message });
    }
  }
  return (
    <div className="grid g3" style={{ alignItems: 'start' }}>
      <section className="panel span2" aria-labelledby="cf-h">
        <div className="panel-head">
          <span className="eyebrow" id="cf-h">
            Cash flow · last 12 months
          </span>
          <Link to="/reports" className="btn sm ghost">
            Reports →
          </Link>
        </div>
        <PairBars
          title="Monthly income versus spending"
          labels={o.flows.map((f) => shortMonth(f.month))}
          a={{ name: 'Income', color: '#8FE0B6', values: o.flows.map((f) => f.income) }}
          b={{ name: 'Spending', color: '#E8C176', values: o.flows.map((f) => f.expense) }}
          currency={cur}
        />
        <p className="hint" style={{ marginBottom: 0 }}>
          Transfers between your own accounts are excluded. Savings rate this month: {pct(o.snapshot.savingsRateBp)} (net ÷ income).
        </p>
      </section>
      <section className="panel" aria-labelledby="due-h">
        <div className="panel-head">
          <span className="eyebrow" id="due-h">
            Upcoming · next 10 days
          </span>
          <Link to="/goals#recurring" className="btn sm ghost">
            All →
          </Link>
        </div>
        {o.due.length === 0 && <p className="faint">Nothing scheduled.</p>}
        <div className="stack" style={{ gap: 8 }}>
          {o.due.slice(0, 6).map((d) => (
            <div key={`${d.recurringId}-${d.dueDate}`} className="spread" style={{ fontSize: 13 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{d.name}</div>
                <div className="faint" style={{ fontSize: 11.5 }}>
                  {dayMonth(d.dueDate)} {d.overdue ? '· overdue' : d.dueDate <= today ? '· due' : '· scheduled'}
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <Money minor={d.amount} currency={d.currency} />
                {d.dueDate <= today && (
                  <button type="button" className="btn sm" onClick={() => settle(d.recurringId, d.dueDate, 'post')}>
                    Post
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="panel" aria-labelledby="bud-h">
        <div className="panel-head">
          <span className="eyebrow" id="bud-h">
            Budgets · {monthLabel(o.snapshot.month)}
          </span>
          <Link to="/budgets" className="btn sm ghost">
            Manage →
          </Link>
        </div>
        {o.budgets.length === 0 && <p className="faint">No budgets yet.</p>}
        <div className="stack" style={{ gap: 12 }}>
          {o.budgets.slice(0, 6).map((b) => (
            <div key={b.categoryId}>
              <div className="spread" style={{ fontSize: 13 }}>
                <span>
                  {b.categoryName}{' '}
                  <span className={`status-glyph ${b.status === 'over' ? 'neg' : b.status === 'warning' ? 'goldtext' : 'pos'}`}>
                    {b.status === 'over' ? '▲ over' : b.status === 'warning' ? '◆ near' : '● ok'}
                  </span>
                </span>
                <span className="num muted">
                  {formatMoney(b.spent, b.currency, { compactZeros: true })} / {formatMoney(b.available, b.currency, { compactZeros: true })}
                </span>
              </div>
              <div className={`bar ${b.status}`} style={{ marginTop: 5 }}>
                <i style={{ width: `${Math.min(100, (b.ratioBp ?? 100) / 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="panel" aria-labelledby="goal-h">
        <div className="panel-head">
          <span className="eyebrow" id="goal-h">
            Savings Garden
          </span>
          <Link to="/goals" className="btn sm ghost">
            Goals →
          </Link>
        </div>
        {o.goals.length === 0 && <p className="faint">Plant your first goal.</p>}
        <div className="stack" style={{ gap: 12 }}>
          {o.goals.slice(0, 4).map((g) => (
            <div key={g.id}>
              <div className="spread" style={{ fontSize: 13 }}>
                <span>{g.name}</span>
                <span className="num muted">{pct(g.progressBp)}</span>
              </div>
              <div className="bar" style={{ marginTop: 5 }}>
                <i style={{ width: `${g.progressBp / 100}%`, background: g.stage === 'complete' ? 'var(--gold)' : 'var(--mint)' }} />
              </div>
              <div className="faint" style={{ fontSize: 11.5, marginTop: 4 }}>
                <Money minor={g.allocated} currency={g.currency} /> of <Money minor={g.target} currency={g.currency} /> · {g.stage}
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="panel bracket" aria-labelledby="ai-h">
        <div className="panel-head">
          <span className="eyebrow" id="ai-h">
            AI Council
          </span>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Ask the deterministic MIDAS Analyst to explain this month, or connect a local Ollama model. AI can only <em>propose</em> changes — you approve every one.
        </p>
        <div className="row wrap">
          <Link to="/council" className="btn primary">
            Enter the Council
          </Link>
          <Link to="/forecasts" className="btn">
            Run a scenario
          </Link>
        </div>
      </section>
    </div>
  );
}
