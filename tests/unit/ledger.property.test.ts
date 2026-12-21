import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Operation } from '../../src/core/ledger.ts';
import type { Space } from '../../src/db/space.ts';
import { basicChart, tempSpace } from '../helpers/space.ts';

/**
 * Property: for ANY random sequence of operations (valid or not), the ledger stays balanced,
 * failed operations leave no trace, and account balances equal an independently maintained
 * model computed with plain integer bookkeeping.
 */
describe('ledger invariants under random operation sequences', () => {
  let t: ReturnType<typeof tempSpace>;
  let space: Space;
  let c: ReturnType<typeof basicChart>;
  beforeAll(() => {
    t = tempSpace();
    space = t.space;
    c = basicChart(space);
  });
  afterAll(() => t.cleanup());

  it('keeps debits == credits and matches an independent model', () => {
    const ids = () => [c.bank.id, c.wallet.id, c.card.id];
    const opArb = fc.oneof(
      fc.record({ type: fc.constant('income' as const), amount: fc.integer({ min: -5, max: 5_000_000 }), a: fc.nat(2) }),
      fc.record({ type: fc.constant('expense' as const), amount: fc.integer({ min: -5, max: 2_000_000 }), a: fc.nat(2), cat: fc.boolean() }),
      fc.record({ type: fc.constant('transfer' as const), amount: fc.integer({ min: 1, max: 2_000_000 }), a: fc.nat(2), b: fc.nat(2) }),
      fc.record({ type: fc.constant('reverse' as const), pick: fc.nat(1000) }),
    );
    fc.assert(
      fc.property(fc.array(opArb, { minLength: 1, maxLength: 40 }), (ops) => {
        // independent model: natural balances computed by hand
        const before = space.balances();
        const model = new Map(before);
        const bump = (id: string, v: number) => model.set(id, (model.get(id) ?? 0) + v);
        const isLiability = (id: string) => id === c.card.id;
        for (const op of ops) {
          const entriesBefore = space.listEntries({ limit: 1 }).total;
          try {
            if (op.type === 'reverse') {
              const list = space.listEntries({ limit: 500 }).entries.filter((e) => !e.reversedById && !e.reversesId);
              if (list.length === 0) continue;
              const target = list[op.pick % list.length]!;
              space.reverse(target.id, { date: '2026-06-01' });
              for (const l of target.lines) {
                // reversal negates every line's natural effect
                const debitNormal = l.accountType === 'asset' || l.accountType === 'expense';
                bump(l.accountId, debitNormal ? -l.amount : l.amount);
              }
              continue;
            }
            const date = '2026-05-15';
            let o: Operation;
            if (op.type === 'income') o = { type: 'income', date, description: 'inc', amount: op.amount, accountId: ids()[op.a]!, categoryId: c.salary.id };
            else if (op.type === 'expense')
              o = { type: 'expense', date, description: 'exp', amount: op.amount, accountId: ids()[op.a]!, categoryId: op.cat ? c.food.id : c.rent.id };
            else o = { type: 'transfer', date, description: 'tr', amount: op.amount, fromAccountId: ids()[op.a]!, toAccountId: ids()[op.b]! };
            space.postOperation(o);
            // expected effects, computed independently of the engine
            if (o.type === 'income') {
              bump(o.accountId, isLiability(o.accountId) ? -o.amount : o.amount);
              bump(o.categoryId, o.amount);
            } else if (o.type === 'expense') {
              bump(o.categoryId, o.amount);
              bump(o.accountId, isLiability(o.accountId) ? o.amount : -o.amount);
            } else {
              bump(o.fromAccountId, isLiability(o.fromAccountId) ? o.amount : -o.amount);
              bump(o.toAccountId, isLiability(o.toAccountId) ? -o.amount : o.amount);
            }
          } catch {
            // a rejected operation must leave no entry behind
            expect(space.listEntries({ limit: 1 }).total).toBe(entriesBefore);
          }
        }
        const after = space.balances();
        for (const [id, v] of model) expect(after.get(id), id).toBe(v);
        const tb = space.trialBalance();
        expect(tb.reduce((s, r) => s + r.debit, 0)).toBe(tb.reduce((s, r) => s + r.credit, 0));
        expect(space.verifyIntegrity()).toEqual({ ok: true, problems: [] });
      }),
      { numRuns: 60 },
    );
  });
});
