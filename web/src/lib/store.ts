/** Tiny global store (useSyncExternalStore) for auth, preferences, toasts and data invalidation. */
import { useSyncExternalStore } from 'react';

export interface SpaceInfo {
  id: string;
  name: string;
  kind: 'showcase' | 'personal' | 'restored';
  baseCurrency: string;
  createdAt: string;
}

export interface AuthState {
  loaded: boolean;
  needsSetup: boolean;
  authenticated: boolean;
  displayName: string | null;
  csrf: string | null;
  activeSpace: string | null;
  spaces: SpaceInfo[];
  today: string;
  timeZone: string;
}

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  title: string;
  body?: string;
  action?: { label: string; run: () => void };
}

export interface Prefs {
  reducedMotion: boolean;
  speed: number;
  paused: boolean;
  highContrast: boolean;
  simpleCity: boolean;
  composerCollapsed: boolean;
  activityCollapsed: boolean;
  privacy: boolean;
}

interface State {
  auth: AuthState;
  prefs: Prefs;
  toasts: Toast[];
  dataVersion: number;
  entryId: string | null;
  composer: { open: boolean; type?: string; draft?: Record<string, string> };
  observe: boolean;
}

const systemReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function loadPrefs(): Prefs {
  const base: Prefs = { reducedMotion: !!systemReduced, speed: 1, paused: false, highContrast: false, simpleCity: false, composerCollapsed: false, activityCollapsed: false, privacy: false };
  try {
    const raw = localStorage.getItem('midas.prefs');
    if (raw) return { ...base, ...JSON.parse(raw) };
  } catch {
    /* storage unavailable */
  }
  return base;
}

let state: State = {
  auth: { loaded: false, needsSetup: false, authenticated: false, displayName: null, csrf: null, activeSpace: null, spaces: [], today: '', timeZone: 'UTC' },
  prefs: loadPrefs(),
  toasts: [],
  dataVersion: 0,
  entryId: null,
  composer: { open: false },
  observe: false,
};
const listeners = new Set<() => void>();

export function getState() {
  return state;
}

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  for (const l of listeners) l();
}

export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => sel(state),
  );
}

export function setPrefs(p: Partial<Prefs>) {
  setState((s) => ({ prefs: { ...s.prefs, ...p } }));
  try {
    localStorage.setItem('midas.prefs', JSON.stringify(state.prefs));
  } catch {
    /* ignore */
  }
  document.documentElement.dataset.contrast = state.prefs.highContrast ? 'high' : 'normal';
}

let toastSeq = 0;
export function toast(t: Omit<Toast, 'id'>, ms = 5200) {
  const id = ++toastSeq;
  setState((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
  setTimeout(() => dismissToast(id), ms);
}
export function dismissToast(id: number) {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

/** Signal that ledger data changed; every live query refetches. */
export function invalidate() {
  setState((s) => ({ dataVersion: s.dataVersion + 1 }));
}

export function openEntry(id: string | null) {
  setState({ entryId: id });
}

export function openComposer(type?: string, draft?: Record<string, string>) {
  setState({ composer: { open: true, type, draft } });
}

export function setObserve(on: boolean) {
  setState({ observe: on });
  document.documentElement.dataset.observe = on ? '1' : '0';
}
export function closeComposer() {
  setState({ composer: { open: false } });
}
