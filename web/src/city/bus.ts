/**
 * Bridge between finance UI and the city renderer. Works whether or not the city is mounted:
 * without a city, handles are no-ops and the UI still confirms everything in text.
 */
import { type AccountRef, type DomainEvent, type Journey, journeyForEvent } from '../../../src/core/city.ts';
import { formatMoney } from '../lib/format.ts';
import type { AgentHandle, AgentMeta, CityEngine } from './engine.ts';

let engine: CityEngine | null = null;
const seen = new Set<string>();
const listeners = new Set<(e: DomainEvent) => void>();

export function attachEngine(e: CityEngine | null) {
  engine = e;
}

export function getEngine() {
  return engine;
}

const noop: AgentHandle = { id: 'none', confirm: () => {}, fail: () => {} };

export function amountText(e: Pick<DomainEvent, 'payload' | 'type'>): string | null {
  const p = e.payload;
  if (typeof p.amount !== 'number' || !p.currency) return null;
  const sign = p.kind === 'expense' ? -1 : p.kind === 'income' ? 1 : 0;
  return formatMoney(sign ? sign * p.amount : p.amount, p.currency, { signed: sign !== 0 });
}

/** Start a courier for an operation that has NOT been committed yet (it waits at its origin). */
export function dispatchPending(kind: string, from: AccountRef, to: AccountRef, amount: string): AgentHandle {
  if (!engine) return noop;
  const journey = journeyForEvent({ type: 'entry.posted', payload: { kind, from, to } });
  if (!journey) return noop;
  return engine.dispatch(journey, { label: 'Pending', amountText: amount }, true);
}

/** Mark an event as already animated locally (so the poller does not animate it twice). */
export function markSeen(eventId: string | null | undefined) {
  if (eventId) seen.add(eventId);
}

export function isSeen(id: string) {
  return seen.has(id);
}

/** Animate a persisted event. Replays are clearly labelled and never call the API. */
export function playEvent(e: DomainEvent, opts: { replay?: boolean } = {}): AgentHandle {
  for (const l of listeners) l(e);
  if (!engine) return noop;
  const journey: Journey | null = journeyForEvent(e);
  if (!journey) return noop;
  const meta: AgentMeta = {
    label: opts.replay ? `Replay · ${journey.label}` : journey.label,
    amountText: amountText(e),
    eventId: e.id,
    entryId: e.entryId,
    replay: !!opts.replay,
    simulated: e.type === 'scenario.run',
    description: (e.payload.description as string | undefined) ?? null,
  };
  return engine.dispatch(journey, meta, false);
}

export function onEvent(fn: (e: DomainEvent) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
