import { describe, expect, it } from 'vitest';
import { EVENT_TYPES, journeyForEvent } from '../../src/core/city.ts';

const ref = (type: 'asset' | 'expense' | 'income', subtype = 'category') => ({ id: 'x', name: 'x', type, subtype });

describe('city celebrations are derived from authoritative event types', () => {
  it('refunds travel from the market back to the treasury, never as income', () => {
    const j = journeyForEvent({ type: 'entry.posted', payload: { kind: 'refund', from: ref('expense'), to: ref('asset', 'bank') } });
    expect(j).toMatchObject({ from: 'expenses', to: 'treasury', label: 'Refund recorded', celebrate: 'sparkle' });
  });
  it('goal completion plants a flag; a stage change blooms; a plain earmark sparkles', () => {
    expect(journeyForEvent({ type: 'goal.completed', payload: {} })?.celebrate).toBe('flag');
    expect(journeyForEvent({ type: 'goal.contributed', payload: { stageFrom: 'sprout', stageTo: 'young' } })?.celebrate).toBe('bloom');
    expect(journeyForEvent({ type: 'goal.contributed', payload: { stageFrom: 'young', stageTo: 'young' } })?.celebrate).toBe('sparkle');
  });
  it('reconciliation only celebrates when lines are actually reconciled', () => {
    expect(journeyForEvent({ type: 'reconcile.updated', payload: { status: 'reconciled' } })?.celebrate).toBe('check');
    expect(journeyForEvent({ type: 'reconcile.updated', payload: { status: 'cleared' } })?.celebrate).toBe('none');
  });
  it('a failed AI report raises an alert instead of a celebration', () => {
    expect(journeyForEvent({ type: 'ai.report', payload: { status: 'completed' } })?.celebrate).toBe('document');
    expect(journeyForEvent({ type: 'ai.report', payload: { status: 'failed' } })?.celebrate).toBe('alert');
  });
  it('backups, imports and scenarios have their own confirmations; budget alerts are alerts', () => {
    expect(journeyForEvent({ type: 'backup.created', payload: {} })).toMatchObject({ agent: 'archivist', celebrate: 'vault' });
    expect(journeyForEvent({ type: 'import.committed', payload: {} })?.celebrate).toBe('crates');
    expect(journeyForEvent({ type: 'scenario.run', payload: {} })?.celebrate).toBe('orbit');
    expect(journeyForEvent({ type: 'budget.alert', payload: {} })?.celebrate).toBe('alert');
  });
  it('every event type maps to a journey or deliberately to none', () => {
    for (const t of EVENT_TYPES) {
      const j = journeyForEvent({ type: t, payload: { kind: 'expense', from: ref('asset', 'bank'), to: ref('expense') } });
      if (t === 'space.restored') expect(j).toBeNull();
      else expect(j?.celebrate, t).toBeDefined();
    }
  });
});
