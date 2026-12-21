import { Component, type ReactNode, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { isSeen, markSeen, playEvent } from './city/bus.ts';
import { Composer } from './components/Composer.tsx';
import { EntryDrawer } from './components/EntryDrawer.tsx';
import { Toasts } from './components/Toasts.tsx';
import { api, setCsrf, setUnauthorizedHandler } from './lib/api.ts';
import { Link, navigate, usePath } from './lib/router.tsx';
import { type AuthState, closeComposer, getState, invalidate, openComposer, setObserve, setPrefs, setState, toast, useStore } from './lib/store.ts';
import type { DomainEvent } from './lib/types.ts';
import { AuthPage } from './pages/AuthPage.tsx';
import { CityPage } from './pages/CityPage.tsx';

const LedgerPage = lazy(() => import('./pages/LedgerPage.tsx').then((m) => ({ default: m.LedgerPage })));
const BudgetsPage = lazy(() => import('./pages/BudgetsPage.tsx').then((m) => ({ default: m.BudgetsPage })));
const GoalsPage = lazy(() => import('./pages/GoalsPage.tsx').then((m) => ({ default: m.GoalsPage })));
const ForecastsPage = lazy(() => import('./pages/ForecastsPage.tsx').then((m) => ({ default: m.ForecastsPage })));
const PortfolioPage = lazy(() => import('./pages/PortfolioPage.tsx').then((m) => ({ default: m.PortfolioPage })));
const CouncilPage = lazy(() => import('./pages/CouncilPage.tsx').then((m) => ({ default: m.CouncilPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage.tsx').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage })));
const ImportPage = lazy(() => import('./pages/ImportPage.tsx').then((m) => ({ default: m.ImportPage })));

class PageBoundary extends Component<{ children: ReactNode; path: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { path: string }) {
    if (prev.path !== this.props.path && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <span className="eyebrow">Display error</span>
        <h1 className="page-title" style={{ marginTop: 10 }}>
          This view could not be <em>drawn</em>.
        </h1>
        <p className="page-sub">Your ledger is unaffected — this is a display problem only. {this.state.error.message}</p>
        <button type="button" className="btn" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </div>
    );
  }
}

const NAV = [
  ['/', 'City'],
  ['/ledger', 'Ledger'],
  ['/budgets', 'Budgets'],
  ['/goals', 'Goals'],
  ['/forecasts', 'Forecasts'],
  ['/portfolio', 'Portfolio'],
  ['/council', 'AI Council'],
  ['/reports', 'Reports'],
] as const;

export async function refreshAuth() {
  const a = await api.get<Omit<AuthState, 'loaded'>>('/api/auth/state');
  setCsrf(a.csrf);
  setState({ auth: { ...a, loaded: true } });
  return a;
}

export function Glyph({ size = 18 }: { size?: number }) {
  return (
    <svg className="glyph" width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      <path fill="#E8C176" d="M7 1h2v1h1v1h1v1h1v1h1v1h1v4h-1v1h-1v1h-1v1h-1v1H9v1H7v-1H6v-1H5v-1H4v-1H3v-1H2V6h1V5h1V4h1V3h1V2h1z" />
      <path fill="#080B16" d="M7 5h2v1h1v4H9v1H7v-1H6V6h1z" />
      <path fill="#FFE3A3" d="M7 2h2v1H7z" />
    </svg>
  );
}

function SpaceSwitcher() {
  const auth = useStore((s) => s.auth);
  const active = auth.spaces.find((s) => s.id === auth.activeSpace);
  async function switchTo(id: string) {
    await api.post(`/api/spaces/${id}/activate`, {});
    await refreshAuth();
    invalidate();
    toast({ kind: 'info', title: `Switched to ${auth.spaces.find((s) => s.id === id)?.name}` });
  }
  return (
    <label className="row" style={{ gap: 6 }}>
      <span className="sr-only">Finance space</span>
      {active?.kind === 'showcase' && (
        <span className="tag violet hide-mobile" title="Synthetic, fictional data">
          Demo
        </span>
      )}
      <select className="input" style={{ height: 32, width: 'auto', maxWidth: 200, fontSize: 12.5 }} value={auth.activeSpace ?? ''} onChange={(e) => (e.target.value === '__new' ? navigate('/settings#spaces') : switchTo(e.target.value))} data-testid="space-switcher">
        {auth.spaces.map((s) => (
          <option key={s.id} value={s.id}>
            {s.kind === 'showcase' ? `${s.name} (demo)` : s.name}
          </option>
        ))}
        <option value="__new">+ New space…</option>
      </select>
    </label>
  );
}

function ComposerModal() {
  const c = useStore((s) => s.composer);
  useEffect(() => {
    if (!c.open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeComposer();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [c.open]);
  if (!c.open) return null;
  return (
    <>
      <div className="scrim" onClick={closeComposer} aria-hidden="true" />
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="composer-title" style={{ padding: 22 }}>
        <div className="spread" style={{ marginBottom: 14 }}>
          <h2 id="composer-title" className="display" style={{ margin: 0, fontSize: 28, fontWeight: 400 }}>
            Record a transaction
          </h2>
          <button type="button" className="btn ghost icon" aria-label="Close" onClick={closeComposer}>
            ×
          </button>
        </div>
        <Composer initialType={c.type} draft={c.draft} onDone={closeComposer} />
      </div>
    </>
  );
}

function PrivacyToggle() {
  const privacy = useStore((s) => s.prefs.privacy);
  return (
    <button
      type="button"
      className="btn sm ghost icon hide-mobile"
      aria-pressed={privacy}
      aria-label={privacy ? 'Show amounts (privacy mode is on)' : 'Hide amounts and account names (privacy mode)'}
      title="Privacy mode (P)"
      onClick={() => setPrefs({ privacy: !privacy })}
      data-testid="topbar-privacy"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges">
        <path fill="currentColor" d="M5 4h6v1h2v1h1v1h1v2h-1v1h-1v1h-2v1H5v-1H3v-1H2V9H1V7h1V6h1V5h2zm1 2v1H5v2h1v1h4V9h1V7h-1V6z" />
        {privacy && <path fill="currentColor" d="M2 2h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h-1v-1h-1v-1h-1v-1h-1v-1h-1V9H9V8H8V7H7V6H6V5H5V4H4V3H3V2H2z" />}
      </svg>
    </button>
  );
}

function ShortcutHelp({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const rows: [string, string][] = [
    ['N', 'Record a transaction'],
    ['O', 'Observation mode (Esc to leave)'],
    ['P', 'Privacy mode — hide amounts and names'],
    ['/', 'Search the ledger'],
    ['?', 'This help'],
  ];
  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="kb-title" style={{ padding: 22, width: 'min(420px, calc(100vw - 24px))' }}>
        <div className="spread" style={{ marginBottom: 12 }}>
          <h2 id="kb-title" className="display" style={{ margin: 0, fontSize: 26, fontWeight: 400 }}>
            Keyboard shortcuts
          </h2>
          <button type="button" className="btn ghost icon" aria-label="Close" onClick={onClose} autoFocus>
            ×
          </button>
        </div>
        <dl className="kv" style={{ gridTemplateColumns: '48px 1fr' }}>
          {rows.map(([k, d]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt>
                <kbd className="kbd">{k}</kbd>
              </dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}

/** Poll for events created elsewhere (imports, recurring auto-post, MCP proposals, other tabs). */
function useEventPoller(enabled: boolean) {
  const seqRef = useRef<number | null>(null);
  const space = useStore((s) => s.auth.activeSpace);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset per space
  useEffect(() => {
    seqRef.current = null;
  }, [space]);
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stop) return;
      if (!document.hidden) {
        try {
          if (seqRef.current === null) {
            const r = await api.get<{ events: DomainEvent[]; latestSeq: number }>('/api/events?after=0&limit=1');
            seqRef.current = r.latestSeq;
          } else {
            const r = await api.get<{ events: DomainEvent[]; latestSeq: number }>(`/api/events?after=${seqRef.current}&limit=50`);
            let fresh = 0;
            for (const e of r.events) {
              seqRef.current = Math.max(seqRef.current ?? 0, e.seq);
              if (isSeen(e.id)) continue;
              markSeen(e.id);
              playEvent(e);
              fresh++;
            }
            if (fresh) invalidate();
          }
        } catch {
          /* transient */
        }
      }
      timer = setTimeout(tick, 4000);
    };
    tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [enabled]);
}

export function App() {
  const auth = useStore((s) => s.auth);
  const path = usePath();
  const prefs = useStore((s) => s.prefs);
  const [bootError, setBootError] = useState<string | null>(null);

  const boot = useCallback(() => {
    refreshAuth().catch((e) => setBootError((e as Error).message));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: boot once on mount
  useEffect(() => {
    boot();
    setUnauthorizedHandler(() => {
      if (getState().auth.authenticated) {
        toast({ kind: 'info', title: 'Session ended', body: 'Please sign in again.' });
        boot();
      }
    });
    document.documentElement.dataset.contrast = prefs.highContrast ? 'high' : 'normal';
  }, []);

  useEventPoller(auth.authenticated);

  const [help, setHelp] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = getState();
      if (e.key === 'Escape' && st.observe) {
        setObserve(false);
        return;
      }
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey || !auth.authenticated) return;
      if (st.entryId || st.composer.open) return;
      if (e.key === 'n') {
        e.preventDefault();
        openComposer();
      } else if (e.key === 'o') {
        e.preventDefault();
        if (location.pathname !== '/') navigate('/');
        setObserve(!st.observe);
      } else if (e.key === 'p') {
        e.preventDefault();
        setPrefs({ privacy: !st.prefs.privacy });
        toast({ kind: 'info', title: st.prefs.privacy ? 'Privacy mode off' : 'Privacy mode on', body: st.prefs.privacy ? undefined : 'Amounts and account names are hidden on screen.' }, 2200);
      } else if (e.key === '/') {
        e.preventDefault();
        if (!location.pathname.startsWith('/ledger')) navigate('/ledger');
        setTimeout(() => (document.querySelector('[data-testid="ledger-search"]') as HTMLInputElement | null)?.focus(), 120);
      } else if (e.key === '?') {
        e.preventDefault();
        setHelp(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [auth.authenticated]);

  if (bootError) {
    return (
      <div className="page">
        <h1 className="page-title">MIDAS is unreachable</h1>
        <p className="page-sub">{bootError}</p>
        <button type="button" className="btn" onClick={boot}>
          Retry
        </button>
      </div>
    );
  }
  if (!auth.loaded) return <div className="page faint">Opening MIDAS…</div>;
  if (!auth.authenticated) return <AuthPage needsSetup={auth.needsSetup} onDone={boot} />;

  const page = (() => {
    if (path === '/') return <CityPage />;
    if (path.startsWith('/ledger')) return <LedgerPage />;
    if (path.startsWith('/budgets')) return <BudgetsPage />;
    if (path.startsWith('/goals')) return <GoalsPage />;
    if (path.startsWith('/forecasts')) return <ForecastsPage />;
    if (path.startsWith('/portfolio')) return <PortfolioPage />;
    if (path.startsWith('/council')) return <CouncilPage />;
    if (path.startsWith('/reports')) return <ReportsPage />;
    if (path.startsWith('/import')) return <ImportPage />;
    if (path.startsWith('/settings')) return <SettingsPage />;
    return (
      <div className="page">
        <h1 className="page-title">Not found</h1>
        <Link to="/">Back to the city</Link>
      </div>
    );
  })();

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <Link to="/" className="wordmark" aria-label="MIDAS home">
          <Glyph />
          <span>MIDAS</span>
        </Link>
        <nav className="nav" aria-label="Primary">
          {NAV.map(([to, label]) => (
            <Link key={to} to={to}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="right">
          <PrivacyToggle />
          <SpaceSwitcher />
          <button type="button" className="btn primary sm hide-mobile" onClick={() => openComposer()} title="Record a transaction (N)" data-testid="record-btn">
            + Record
          </button>
          <Link to="/settings" className="btn sm ghost icon" aria-label="Settings" title="Settings">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges">
              <path fill="currentColor" d="M7 1h2v2h1v1h2v2h2v4h-2v2h-2v1H9v2H7v-2H6v-1H4v-2H2V6h2V4h2V3h1zm0 5v1H6v2h1v1h2V9h1V7H9V6z" />
            </svg>
          </Link>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <PageBoundary path={path}>
          <Suspense fallback={<div className="page faint">Loading…</div>}>{page}</Suspense>
        </PageBoundary>
      </main>
      <nav className="mobile-nav" aria-label="Mobile">
        <Link to="/">City</Link>
        <Link to="/ledger">Ledger</Link>
        <button type="button" className="rec" aria-label="Record a transaction" onClick={() => openComposer()}>
          +
        </button>
        <Link to="/budgets">Budgets</Link>
        <Link to="/goals">Goals</Link>
      </nav>
      <EntryDrawer />
      <ComposerModal />
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
      <Toasts />
    </>
  );
}
