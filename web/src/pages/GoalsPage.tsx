import { type FormEvent, useEffect, useRef, useState } from 'react';
import { markSeen, playEvent } from '../city/bus.ts';
import { plot } from '../city/world.ts';
import { Money } from '../components/Money.tsx';
import { api, ApiError, newRequestKey } from '../lib/api.ts';
import { checkAmount, dayMonth, formatMoney, monthLabel, pct, shortDate } from '../lib/format.ts';
import { invalidate, openEntry, toast, useStore } from '../lib/store.ts';
import type { Account, DomainEvent, DueItem, Goal } from '../lib/types.ts';
import { useApi } from '../lib/useApi.ts';

const THEMES: { id: Goal['theme']; label: string }[] = [
  { id: 'auto', label: 'Automatic (from the name)' },
  { id: 'shield', label: 'Protective oak — safety funds' },
  { id: 'travel', label: 'Lantern tree — travel' },
  { id: 'tech', label: 'Crystal plant — technology' },
  { id: 'home', label: 'Little house — home' },
  { id: 'bloom', label: 'Blossom tree — anything else' },
];

function GoalArt({ stage, visual }: { stage: Goal['stage']; visual: Goal['visual'] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!.getContext('2d')!;
    c.clearRect(0, 0, 32, 32);
    c.fillStyle = '#2A3A36';
    c.fillRect(4, 27, 24, 3);
    c.fillStyle = '#3E8A6A';
    c.fillRect(4, 27, 24, 1);
    plot(c, 15, 28, stage, visual);
  }, [stage, visual]);
  return <canvas ref={ref} width={32} height={32} className="goal-art" role="img" aria-label={`Garden plot (${visual}), stage: ${stage}`} />;
}

export function GoalsPage() {
  const { data } = useApi<{ goals: Goal[] }>('/api/goals');
  const { data: acc } = useApi<{ accounts: Account[] }>('/api/accounts');
  const goals = data?.goals ?? [];
  const assets = (acc?.accounts ?? []).filter((a) => a.type === 'asset' && !a.archived);
  useEffect(() => {
    if (location.hash === '#recurring') document.getElementById('recurring')?.scrollIntoView();
  }, []);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Savings Garden</span>
          <h1 className="page-title" style={{ marginTop: 10 }}>
            Goals &amp; <em>commitments</em>
          </h1>
          <p className="page-sub">
            Goals are <strong>earmarks</strong> of money you already hold — contributing reserves part of an account’s balance; it does not move money or change net worth. Earmarks can never exceed the account’s balance.
          </p>
        </div>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', alignItems: 'start' }} data-layout="budgets">
        <section className="stack" style={{ gap: 14 }} aria-label="Savings goals">
          {goals.length === 0 && (
            <div className="panel empty">
              <div className="display">Plant your first seed</div>
              Create a goal on the right. The garden in the city grows as you allocate.
            </div>
          )}
          {goals.map((g) => (
            <GoalCard key={g.id} g={g} />
          ))}
        </section>
        <aside className="panel bracket">
          <div className="eyebrow" style={{ marginBottom: 12 }}>
            New goal
          </div>
          <NewGoal assets={assets} />
        </aside>
      </div>
      <Recurring accounts={acc?.accounts ?? []} />
    </div>
  );
}

function GoalCard({ g }: { g: Goal }) {
  const today = useStore((s) => s.auth.today);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const keyRef = useRef<string | null>(null);
  async function move(direction: 'contribute' | 'withdraw') {
    const err = checkAmount(amount, g.currency);
    if (err) return toast({ kind: 'error', title: 'Check the amount', body: err });
    setBusy(true);
    const key = (keyRef.current ??= newRequestKey('goal'));
    try {
      const r = await api.post<{ goal: Goal; event: DomainEvent; replayed: boolean }>(`/api/goals/${g.id}/move`, { direction, amount: amount.trim(), date: today }, key);
      markSeen(r.event.id);
      playEvent(r.event);
      toast({ kind: 'success', title: direction === 'contribute' ? `Earmarked for ${g.name}` : `Released from ${g.name}`, body: `${formatMoney(r.goal.allocated, g.currency)} of ${formatMoney(g.target, g.currency)} · ${r.goal.stage}` });
      setAmount('');
      keyRef.current = null;
      invalidate();
    } catch (e) {
      keyRef.current = null;
      toast({ kind: 'error', title: 'Not saved', body: e instanceof ApiError ? e.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="panel goal-card" data-testid="goal-card">
      <GoalArt stage={g.stage} visual={g.visual ?? 'bloom'} />
      <div className="stack" style={{ gap: 10, minWidth: 0 }}>
        <div className="spread" style={{ alignItems: 'flex-start' }}>
          <div>
            <div className="display" style={{ fontSize: 26, lineHeight: 1.1 }}>
              {g.name}
            </div>
            <div className="faint" style={{ fontSize: 12.5 }}>
              {g.accountName ? `Earmarked in ${g.accountName}` : 'Not tied to an account'}
              {g.deadline ? ` · by ${shortDate(g.deadline)}` : ''}
            </div>
          </div>
          <span className={`tag ${g.stage === 'complete' ? 'gold' : 'mint'}`}>{g.stage === 'complete' ? '✓ complete' : g.stage}</span>
        </div>
        {g.overEarmarked && (
          <div className="notice coral" role="alert" data-testid="over-earmarked">
            <span>!</span>
            <span>
              {g.accountName} now holds less than the total earmarked for goals. Nothing was changed automatically — release some earmarks or add money to the account so goals reflect what you actually hold.
            </span>
          </div>
        )}
        <div>
          <div className="spread num" style={{ fontSize: 14 }}>
            <span>
              {formatMoney(g.allocated, g.currency)} <span className="faint">of {formatMoney(g.target, g.currency)}</span>
            </span>
            <span>{pct(g.progressBp)}</span>
          </div>
          <div className="bar" style={{ marginTop: 6, height: 8 }} role="progressbar" aria-valuenow={Math.round(g.progressBp / 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`${g.name} progress`}>
            <i style={{ width: `${g.progressBp / 100}%`, background: g.stage === 'complete' ? 'var(--gold)' : 'var(--mint)' }} />
          </div>
          {g.monthlyNeeded !== null && g.remaining > 0 && (
            <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>
              {g.monthsLeft && g.monthsLeft > 0 ? `${formatMoney(g.monthlyNeeded, g.currency)}/month for ${g.monthsLeft} months reaches the target (remaining ÷ months left).` : 'Deadline reached.'}
            </div>
          )}
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <input className="input" style={{ width: 150 }} inputMode="decimal" placeholder="Amount" aria-label={`Amount for ${g.name}`} value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="goal-amount" />
          <button type="button" className="btn primary sm" disabled={busy} onClick={() => move('contribute')} data-testid="goal-contribute">
            Earmark
          </button>
          <button type="button" className="btn sm" disabled={busy || g.allocated === 0} onClick={() => move('withdraw')}>
            Release
          </button>
          <label className="sr-only" htmlFor={`theme-${g.id}`}>
            Garden theme for {g.name}
          </label>
          <select
            id={`theme-${g.id}`}
            className="input"
            style={{ width: 'auto', height: 28, fontSize: 12 }}
            value={g.theme ?? 'auto'}
            onChange={async (e) => {
              await api.patch(`/api/goals/${g.id}`, { theme: e.target.value });
              invalidate();
            }}
          >
            {THEMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <button type="button" className="btn sm ghost" onClick={() => setShowHistory(!showHistory)} aria-expanded={showHistory}>
            History ({g.movements.length})
          </button>
        </div>
        {showHistory && (
          <ol className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 4, fontSize: 12.5 }}>
            {[...g.movements].reverse().map((m) => (
              <li key={m.id} className="spread">
                <span className="faint">
                  {shortDate(m.date)} · {m.note ?? (m.amount > 0 ? 'Earmarked' : 'Released')}
                </span>
                <Money minor={m.amount} currency={g.currency} signed tone="auto" />
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function NewGoal({ assets }: { assets: Account[] }) {
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [deadline, setDeadline] = useState('');
  const [accountId, setAccountId] = useState('');
  const [theme, setTheme] = useState<Goal['theme']>('auto');
  const [busy, setBusy] = useState(false);
  const cur = assets.find((a) => a.id === accountId)?.currency ?? 'INR';
  async function submit(e: FormEvent) {
    e.preventDefault();
    const err = checkAmount(target, cur);
    if (err) return toast({ kind: 'error', title: 'Check the target', body: err });
    setBusy(true);
    try {
      await api.post('/api/goals', { name, target: target.trim(), deadline: deadline || null, accountId: accountId || null, theme });
      toast({ kind: 'success', title: `Goal “${name}” planted` });
      setName('');
      setTarget('');
      setDeadline('');
      invalidate();
    } catch (e2) {
      toast({ kind: 'error', title: 'Goal not created', body: e2 instanceof ApiError ? e2.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="stack" style={{ gap: 10 }}>
      <label className="field">
        <span>Name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} data-testid="goal-name" />
      </label>
      <label className="field">
        <span>Target</span>
        <input className="input" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="0.00" data-testid="goal-target" />
      </label>
      <label className="field">
        <span>Deadline (optional)</span>
        <input className="input" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
      </label>
      <label className="field">
        <span>Earmark against</span>
        <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          <option value="">No specific account</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Garden plot</span>
        <select className="input" value={theme} onChange={(e) => setTheme(e.target.value as Goal['theme'])}>
          {THEMES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn primary" disabled={busy} data-testid="goal-create">
        Plant goal
      </button>
    </form>
  );
}

interface RecurringItem {
  id: string;
  name: string;
  opType: string;
  amount: number;
  currency: string;
  accountName: string;
  counterName: string;
  frequency: string;
  interval: number;
  nextDue: string | null;
  autoPost: boolean;
  active: boolean;
  timezone: string;
  lastRun: { dueDate: string; status: string; entryId: string | null } | null;
}

function Recurring({ accounts }: { accounts: Account[] }) {
  const today = useStore((s) => s.auth.today);
  const tz = useStore((s) => s.auth.timeZone);
  const { data, reload } = useApi<{ items: RecurringItem[]; upcoming: DueItem[] }>('/api/recurring?horizon=31');
  const [open, setOpen] = useState(false);
  async function settle(d: DueItem, action: 'post' | 'skip') {
    try {
      const r = await api.post<{ status: string; replayed: boolean; event: DomainEvent | null; entryId: string | null }>(`/api/recurring/${d.recurringId}/settle`, { dueDate: d.dueDate, action });
      if (r.event) {
        markSeen(r.event.id);
        playEvent(r.event);
      }
      toast({
        kind: 'success',
        title: action === 'post' ? (r.replayed ? 'Already posted earlier' : `Posted “${d.name}”`) : `Skipped ${dayMonth(d.dueDate)}`,
        action: r.entryId ? { label: 'View entry', run: () => openEntry(r.entryId!) } : undefined,
      });
      invalidate();
    } catch (e) {
      toast({ kind: 'error', title: 'Not settled', body: (e as Error).message });
    }
  }
  async function toggle(i: RecurringItem, patch: { active?: boolean; autoPost?: boolean }) {
    if (patch.autoPost && !confirm(`Auto-post “${i.name}”? MIDAS will record each due occurrence in the ledger automatically (at most once per date). This never moves real money.`)) return;
    await api.patch(`/api/recurring/${i.id}`, patch);
    reload();
  }
  return (
    <section id="recurring" style={{ marginTop: 40 }} aria-labelledby="rec-h">
      <div className="page-head" style={{ marginBottom: 16 }}>
        <div>
          <span className="eyebrow">Messengers</span>
          <h2 id="rec-h" className="page-title" style={{ fontSize: 34, marginTop: 10 }}>
            Recurring &amp; <em>upcoming</em>
          </h2>
          <p className="page-sub">Scheduled items are separate from posted entries. Nothing is recorded until you post it — unless you explicitly enable auto-post for that item.</p>
        </div>
        <button type="button" className="btn" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Close' : '+ New schedule'}
        </button>
      </div>
      {open && <NewRecurring accounts={accounts} tz={tz} today={today} onDone={() => setOpen(false)} />}
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="panel">
          <div className="eyebrow" style={{ marginBottom: 10 }}>
            Due &amp; next 31 days
          </div>
          {(data?.upcoming ?? []).length === 0 && <p className="faint">Nothing scheduled.</p>}
          <div className="stack" style={{ gap: 8 }}>
            {(data?.upcoming ?? []).map((d) => (
              <div key={`${d.recurringId}-${d.dueDate}`} className="spread" style={{ fontSize: 13 }}>
                <div style={{ minWidth: 0 }}>
                  <div>{d.name}</div>
                  <div className="faint" style={{ fontSize: 11.5 }}>
                    {shortDate(d.dueDate)} · {d.opType} {d.overdue ? '· overdue' : d.dueDate <= today ? '· due today' : ''} {d.autoPost ? '· auto' : ''}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <Money minor={d.amount} currency={d.currency} />
                  {d.dueDate <= today && (
                    <>
                      <button type="button" className="btn sm" onClick={() => settle(d, 'post')}>
                        Post
                      </button>
                      <button type="button" className="btn sm ghost" onClick={() => settle(d, 'skip')}>
                        Skip
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="panel" style={{ padding: 0 }}>
          <div className="table-wrap">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Schedule</th>
                  <th>Next</th>
                  <th className="amt">Amount</th>
                  <th>Auto</th>
                </tr>
              </thead>
              <tbody>
                {(data?.items ?? []).map((i) => (
                  <tr key={i.id} style={{ opacity: i.active ? 1 : 0.55 }}>
                    <td>
                      <div>{i.name}</div>
                      <div className="faint" style={{ fontSize: 11.5 }}>
                        {i.interval > 1 ? `every ${i.interval} ` : ''}
                        {i.frequency} · {i.accountName} → {i.counterName} · {i.timezone}
                      </div>
                    </td>
                    <td className="num faint">{i.nextDue ? dayMonth(i.nextDue) : 'ended'}</td>
                    <td className="amt">
                      <Money minor={i.amount} currency={i.currency} />
                    </td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        <label className="check" title="Auto-post due occurrences">
                          <input type="checkbox" checked={i.autoPost} onChange={(e) => toggle(i, { autoPost: e.target.checked })} aria-label={`Auto-post ${i.name}`} />
                        </label>
                        <button type="button" className="btn sm ghost" onClick={() => toggle(i, { active: !i.active })}>
                          {i.active ? 'Pause' : 'Resume'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}

function NewRecurring({ accounts, tz, today, onDone }: { accounts: Account[]; tz: string; today: string; onDone: () => void }) {
  const [opType, setOpType] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [counterId, setCounterId] = useState('');
  const [frequency, setFrequency] = useState('monthly');
  const [anchorDate, setAnchor] = useState(today);
  const live = accounts.filter((a) => !a.archived);
  const money = live.filter((a) => a.type === 'asset' || a.type === 'liability');
  const counters = opType === 'expense' ? live.filter((a) => a.type === 'expense') : opType === 'income' ? live.filter((a) => a.type === 'income') : money;
  const acc = accountId || money[0]?.id || '';
  const ctr = counterId && counters.some((c) => c.id === counterId) ? counterId : (counters.find((c) => c.id !== acc)?.id ?? '');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const cur = live.find((a) => a.id === acc)?.currency ?? 'INR';
    const err = checkAmount(amount, cur);
    if (err) return toast({ kind: 'error', title: 'Check the amount', body: err });
    try {
      await api.post('/api/recurring', { name, opType, amount: amount.trim(), accountId: acc, counterId: ctr, frequency, interval: 1, anchorDate, timezone: tz, autoPost: false });
      toast({ kind: 'success', title: 'Schedule created', body: `First occurrence ${shortDate(anchorDate)}. Nothing is posted until you choose to.` });
      invalidate();
      onDone();
    } catch (e2) {
      toast({ kind: 'error', title: 'Not created', body: e2 instanceof ApiError ? e2.message : 'Failed' });
    }
  }
  return (
    <form className="panel bracket" onSubmit={submit} style={{ marginBottom: 16 }}>
      <div className="grid g4" style={{ gap: 10 }}>
        <label className="field">
          <span>Type</span>
          <select className="input" value={opType} onChange={(e) => setOpType(e.target.value as typeof opType)}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
            <option value="transfer">Transfer</option>
          </select>
        </label>
        <label className="field">
          <span>Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </label>
        <label className="field">
          <span>Amount</span>
          <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="field">
          <span>Frequency</span>
          <select className="input" value={frequency} onChange={(e) => setFrequency(e.target.value)}>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
            <option value="daily">Daily</option>
          </select>
        </label>
        <label className="field">
          <span>{opType === 'income' ? 'Into' : 'From'}</span>
          <select className="input" value={acc} onChange={(e) => setAccountId(e.target.value)}>
            {money.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{opType === 'transfer' ? 'To' : 'Category'}</span>
          <select className="input" value={ctr} onChange={(e) => setCounterId(e.target.value)}>
            {counters.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>First date</span>
          <input className="input" type="date" value={anchorDate} onChange={(e) => setAnchor(e.target.value)} />
        </label>
        <div className="field">
          <span>Time zone</span>
          <div className="input" style={{ display: 'flex', alignItems: 'center' }}>
            {tz}
          </div>
        </div>
      </div>
      <div className="spread" style={{ marginTop: 12 }}>
        <span className="hint">Monthly schedules keep the start day, clamped to short months (31 Jan → 28 Feb). Starts {monthLabel(anchorDate.slice(0, 7))}.</span>
        <button type="submit" className="btn primary">
          Create schedule
        </button>
      </div>
    </form>
  );
}
