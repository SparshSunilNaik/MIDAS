import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { DISTRICT_LABEL, type District, journeyForEvent } from '../../../src/core/city.ts';
import { onEvent, playEvent } from '../city/bus.ts';
import { type CityPrefs, CityView, followAgent, getCity } from '../city/CityView.tsx';
import type { Selection } from '../city/engine.ts';
import { CITIZEN, PERSONA } from '../city/personas.ts';
import { cityStateFrom } from '../city/state.ts';
import { DEFAULT_STATE } from '../city/world.ts';
import { PairBars } from '../components/Charts.tsx';
import { Composer } from '../components/Composer.tsx';
import { Money } from '../components/Money.tsx';
import { api } from '../lib/api.ts';
import { dayMonth, formatMoney, isPrivate, maskName, monthLabel, pct, shortDate, shortMonth, SUBTYPE_LABEL, timeAgo } from '../lib/format.ts';
import { Link, navigate } from '../lib/router.tsx';
import { invalidate, openComposer, openEntry, setObserve, setPrefs, toast, useStore } from '../lib/store.ts';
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

const DEFAULT_PREFS: CityPrefs = { lighting: 'night', weather: 'clear', ambient: true, citizens: true };

function eventTitle(e: DomainEvent) {
  return (e.payload.description as string | undefined) ?? journeyForEvent(e)?.label ?? e.type;
}

export function CityPage() {
  const { data: o } = useApi<Overview>('/api/overview');
  const { data: pf } = useApi<{ summary: { unrealized?: number | null } }>('/api/portfolio');
  const { data: cityData, setData: setCityData } = useApi<{ cityName: string; prefs: CityPrefs }>('/api/city');
  const [selected, setSelected] = useState<Selection>(null);
  const [live, setLive] = useState<DomainEvent[]>([]);
  const [tab, setTab] = useState<'activity' | 'inspect'>('activity');
  const auth = useStore((s) => s.auth);
  const prefs = useStore((s) => s.prefs);
  const observe = useStore((s) => s.observe);
  const cityPrefs = { ...DEFAULT_PREFS, ...(cityData?.prefs ?? {}) };
  // while the inspector is open, the dispatch panel folds away so the two never overlap
  const inspecting = tab === 'inspect' && !!selected && !prefs.activityCollapsed;
  const composerFolded = prefs.composerCollapsed || inspecting;

  useEffect(() => onEvent((e) => setLive((l) => [e, ...l.filter((x) => x.id !== e.id)].slice(0, 30))), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: open the inspector on new selections only
  useEffect(() => {
    if (selected) {
      setTab('inspect');
      if (prefs.activityCollapsed) setPrefs({ activityCollapsed: false });
    }
  }, [selected]);
  useEffect(() => () => setObserve(false), []);

  async function updatePrefs(p: Partial<CityPrefs>) {
    const next = { ...cityPrefs, ...p };
    setCityData({ cityName: cityData?.cityName ?? '', prefs: next });
    try {
      await api.put('/api/city', { prefs: p });
    } catch (e) {
      toast({ kind: 'error', title: 'City preference not saved', body: (e as Error).message });
    }
  }

  const trend = (() => {
    const u = pf?.summary?.unrealized;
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

  const isNewSpace = !!o && !o.showcase && o.latestSeq === 0;

  return (
    <>
      <section className={`city-stage ${observe ? 'observing' : ''}`} aria-label="MIDAS City" data-lighting={cityPrefs.lighting}>
        <CityView state={state} selected={selected} onSelect={setSelected} describe={describe} prefs={cityPrefs} onPrefs={updatePrefs} />
        {!observe && (
          <div className="hud hud-tl">
            <div className="row wrap" style={{ gap: 8 }}>
              <span className="eyebrow">MIDAS City · {o ? monthLabel(o.snapshot.month) : '—'}</span>
              {o?.showcase && (
                <span className="tag violet" title="Everything in the showcase is synthetic and fictional">
                  Showcase · fictional data
                </span>
              )}
              {prefs.privacy && <span className="tag">Privacy mode</span>}
            </div>
            <h1 className="city-title">
              {o?.cityName ?? cityData?.cityName ?? 'MIDAS'}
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
                {isNewSpace && <WelcomeCard />}
              </div>
            )}
          </div>
        )}
        {observe && (
          <div className="hud observe-title" aria-live="polite">
            <span className="display">{o?.cityName ?? 'MIDAS'}</span>
            <span className="eyebrow plain">Observation mode · press Esc to return</span>
          </div>
        )}
        {!observe && (
          <div className="hud hud-tr">
            <div className="panel glass bracket" style={composerFolded ? { padding: '10px 14px' } : undefined}>
              <div className="panel-head" style={composerFolded ? { margin: 0 } : undefined}>
                <span className="eyebrow">Dispatch a courier</span>
                <div className="row" style={{ gap: 2 }}>
                  {!composerFolded && (
                    <button type="button" className="btn sm ghost" onClick={() => navigate('/ledger')}>
                      Ledger →
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn sm ghost icon"
                    aria-expanded={!composerFolded}
                    aria-label={composerFolded ? 'Expand courier dispatch' : 'Collapse courier dispatch'}
                    onClick={() => {
                      if (composerFolded) {
                        setPrefs({ composerCollapsed: false });
                        setTab('activity');
                      } else setPrefs({ composerCollapsed: true });
                    }}
                  >
                    {composerFolded ? '+' : '–'}
                  </button>
                </div>
              </div>
              {!composerFolded && <Composer compact />}
            </div>
          </div>
        )}
        {!observe && (
          <div className="hud hud-br">
            <div className="panel glass" style={{ padding: prefs.activityCollapsed ? '8px 12px' : '12px 14px' }}>
              <div className="spread" style={{ marginBottom: prefs.activityCollapsed ? 0 : 8 }}>
                <div className="seg" role="tablist" aria-label="City panel">
                  <button type="button" role="tab" aria-selected={tab === 'activity'} onClick={() => setTab('activity')}>
                    Activity{prefs.activityCollapsed && events.length ? ` · ${events.length}` : ''}
                  </button>
                  <button type="button" role="tab" aria-selected={tab === 'inspect'} onClick={() => setTab('inspect')} disabled={!selected}>
                    Inspector
                  </button>
                </div>
                <button type="button" className="btn sm ghost icon" aria-expanded={!prefs.activityCollapsed} aria-label={prefs.activityCollapsed ? 'Expand activity panel' : 'Collapse activity panel'} onClick={() => setPrefs({ activityCollapsed: !prefs.activityCollapsed })} data-testid="activity-collapse">
                  {prefs.activityCollapsed ? '+' : '–'}
                </button>
              </div>
              {!prefs.activityCollapsed &&
                (tab === 'activity' ? (
                  <div className="activity" data-testid="activity">
                    {events.length === 0 && <p className="faint" style={{ margin: 8 }}>No events yet. Record something to send the first courier.</p>}
                    {events.map((e) => {
                      const j = journeyForEvent(e);
                      return (
                        <div key={e.id} className="row" style={{ gap: 4 }}>
                          <button type="button" className="activity-item" onClick={() => (e.entryId ? openEntry(e.entryId) : replay(e))} title={e.entryId ? 'Open journal entry' : 'Replay'}>
                            <i className="dot" style={{ background: j ? EVENT_COLOR[j.agent] : 'var(--text-3)' }} aria-hidden="true" />
                            <span className="truncate">
                              {prefs.privacy ? (j?.label ?? e.type) : eventTitle(e)}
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
                  <Inspector
                    selected={selected}
                    overview={o}
                    events={events}
                    explain={derived?.explain}
                    onClose={() => {
                      setSelected(null);
                      setTab('activity');
                    }}
                  />
                ))}
            </div>
          </div>
        )}
        {observe && selected && (
          <div className="hud hud-observe-inspector">
            <div className="panel glass" style={{ padding: '12px 14px' }}>
              <Inspector selected={selected} overview={o} events={events} explain={derived?.explain} onClose={() => setSelected(null)} />
            </div>
          </div>
        )}
      </section>

      {!observe && (
        <div className="below-city">
          <div className="page" style={{ paddingTop: 32 }}>
            {o && <BelowCity o={o} today={auth.today} />}
          </div>
        </div>
      )}
    </>
  );
}

function WelcomeCard() {
  return (
    <div className="panel glass welcome" data-testid="welcome">
      <span className="eyebrow">A new city</span>
      <p style={{ margin: '8px 0 10px' }}>Your city is empty and waiting. Four steps bring it to life:</p>
      <ol className="welcome-steps">
        <li>
          <Link to="/ledger?new=account">Add your bank, wallet or card</Link> with today’s balance
        </li>
        <li>
          <button type="button" className="linkish" onClick={() => openComposer('expense')}>
            Record a purchase
          </button>{' '}
          — a courier will carry it
        </li>
        <li>
          <Link to="/budgets">Set a monthly budget</Link>
        </li>
        <li>
          <Link to="/goals">Plant a savings goal</Link> in the garden
        </li>
      </ol>
    </div>
  );
}

function Inspector({
  selected,
  overview: o,
  events,
  explain,
  onClose,
}: {
  selected: Selection;
  overview: Overview | null;
  events: DomainEvent[];
  explain?: { runwayMonths: number | null; avgExpense: number; avgIncome: number };
  onClose: () => void;
}) {
  if (!selected || !o) return <p className="faint">Select a building, courier, garden plot or resident in the city.</p>;
  const cur = o.snapshot.currency;
  const head = (title: string, sub?: string) => (
    <div className="spread">
      <div>
        <strong className="display" style={{ fontSize: 22, fontWeight: 400 }}>
          {title}
        </strong>
        {sub && <div className="faint" style={{ fontSize: 12 }}>{sub}</div>}
      </div>
      <button type="button" className="btn sm ghost icon" aria-label="Close inspector" onClick={onClose}>
        ×
      </button>
    </div>
  );
  if (selected.kind === 'agent') return <AgentInspector id={selected.id} events={events} head={head} />;
  if (selected.kind === 'citizen') {
    const c = getCity()?.citizens.find((x) => x.id === selected.id);
    const p = c ? CITIZEN[c.kind] : null;
    return (
      <div className="stack" style={{ gap: 8 }} data-testid="citizen-inspector">
        {head(p?.name ?? 'Resident', p?.role)}
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {p?.duty ?? 'An ambient resident.'}
        </p>
        <span className="tag" style={{ alignSelf: 'flex-start' }}>
          Scenery · no financial meaning
        </span>
      </div>
    );
  }
  if (selected.kind === 'goal') {
    const g = o.goals[selected.index];
    if (!g) return <p className="faint">That plot is empty.</p>;
    const last = [...g.movements].slice(-3).reverse();
    return (
      <div className="stack" style={{ gap: 8 }} data-testid="goal-inspector">
        {head(g.name, `Savings Garden · ${g.visual} plot · ${g.stage}`)}
        <dl className="kv" style={{ gridTemplateColumns: '90px 1fr' }}>
          <dt>Target</dt>
          <dd>
            <Money minor={g.target} currency={g.currency} />
          </dd>
          <dt>Allocated</dt>
          <dd>
            <Money minor={g.allocated} currency={g.currency} /> · {pct(g.progressBp)}
          </dd>
          <dt>Remaining</dt>
          <dd>
            <Money minor={g.remaining} currency={g.currency} />
          </dd>
          <dt>Deadline</dt>
          <dd>{g.deadline ? shortDate(g.deadline) : '—'}</dd>
          <dt>Earmarked in</dt>
          <dd>{g.accountName ? maskName(g.accountName) : '—'}</dd>
        </dl>
        <div className="bar" style={{ height: 7 }}>
          <i style={{ width: `${g.progressBp / 100}%`, background: g.stage === 'complete' ? 'var(--gold)' : 'var(--mint)' }} />
        </div>
        {last.length > 0 && (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 3, fontSize: 12.5 }}>
            {last.map((m) => (
              <li key={m.id} className="spread">
                <span className="faint">{shortDate(m.date)}</span>
                <Money minor={m.amount} currency={g.currency} signed tone="auto" />
              </li>
            ))}
          </ul>
        )}
        <Link to="/goals" className="btn sm" style={{ alignSelf: 'flex-start' }}>
          Open in Goals
        </Link>
      </div>
    );
  }
  const d = selected.district;
  const accounts = o.snapshot.accounts.filter((a) =>
    d === 'treasury' ? a.type === 'asset' && a.subtype !== 'investment' : d === 'investments' ? a.subtype === 'investment' : d === 'debt' ? a.type === 'liability' : false,
  );
  return (
    <div className="stack" style={{ gap: 10 }} data-testid="inspector">
      {head(DISTRICT_LABEL[d])}
      {accounts.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          {accounts.map((a) => (
            <div key={a.id} className="spread" style={{ fontSize: 13 }}>
              <span className="truncate">
                {maskName(a.name)} <span className="faint">· {SUBTYPE_LABEL[a.subtype] ?? a.subtype}</span>
              </span>
              <Money minor={a.balance} currency={a.currency} />
            </div>
          ))}
        </div>
      )}
      {d === 'treasury' && explain?.runwayMonths != null && (
        <p className="hint" style={{ margin: 0 }}>
          Gold stacks reflect liquid runway: {explain.runwayMonths.toFixed(1)} months of average monthly spending ({formatMoney(explain.avgExpense, cur)}).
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
        o.goals.map((g, i) => (
          <button key={g.id} type="button" className="activity-item" style={{ gridTemplateColumns: '1fr auto' }} onClick={() => getCity()?.select({ kind: 'goal', index: i })}>
            <span className="truncate">
              {g.name} <span className="faint">· {g.stage}</span>
            </span>
            <span className="num">{pct(g.progressBp)}</span>
          </button>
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

function AgentInspector({ id, events, head }: { id: string; events: DomainEvent[]; head: (t: string, s?: string) => ReactNode }) {
  const a = getCity()?.agent(id);
  if (!a) return <p className="faint">That courier has finished its journey.</p>;
  const p = PERSONA[a.kind];
  // delivery history: real persisted events this courier type has carried (most recent first)
  const history = events.filter((e) => journeyForEvent(e)?.agent === a.kind && e.id !== a.eventId).slice(0, 4);
  return (
    <div className="stack" style={{ gap: 8 }} data-testid="agent-inspector">
      {head(p.name, a.replay ? `${p.role} · replay` : p.role)}
      <p className="faint" style={{ margin: 0, fontSize: 12 }}>
        {p.duty}
      </p>
      <dl className="kv" style={{ gridTemplateColumns: '90px 1fr' }}>
        <dt>Status</dt>
        <dd>{a.phase === 'waiting' ? 'Waiting for ledger confirmation' : a.phase === 'failing' ? `Failed — ${a.failMessage}` : a.replay ? 'Replay (visual only)' : a.phase === 'delivering' ? 'Delivered' : 'Delivering a committed event'}</dd>
        <dt>Route</dt>
        <dd>
          {DISTRICT_LABEL[a.journey.from]} → {DISTRICT_LABEL[a.journey.to]}
        </dd>
        <dt>Carrying</dt>
        <dd>{a.label}</dd>
        {a.amountText && (
          <>
            <dt>Amount</dt>
            <dd className="num">{isPrivate() ? '•••••' : a.amountText}</dd>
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
      {history.length > 0 && (
        <div>
          <div className="eyebrow plain" style={{ marginBottom: 4 }}>
            Earlier deliveries (recorded events)
          </div>
          <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 3, fontSize: 12 }}>
            {history.map((e) => (
              <li key={e.id} className="spread">
                <span className="truncate">{eventTitle(e)}</span>
                <span className="faint">{timeAgo(e.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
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
