import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LedgerError } from '../../src/core/ledger.ts';
import type { Space } from '../../src/db/space.ts';
import { basicChart, tempSpace } from '../helpers/space.ts';

let t: ReturnType<typeof tempSpace>;
let space: Space;
let c: ReturnType<typeof basicChart>;
beforeEach(() => {
  t = tempSpace();
  space = t.space;
  c = basicChart(space);
});
afterEach(() => t.cleanup());

const d = '2026-04-10';

describe('posting', () => {
  it('records income, expense and transfer with exact balances', () => {
    space.postOperation({ type: 'opening', date: '2026-04-01', description: 'Opening', amount: 1_000_000, accountId: c.bank.id, equityId: c.equity.id });
    space.postOperation({ type: 'income', date: d, description: 'Salary', amount: 8_500_000, accountId: c.bank.id, categoryId: c.salary.id });
    space.postOperation({ type: 'expense', date: d, description: 'Groceries', amount: 245_050, accountId: c.bank.id, categoryId: c.food.id });
    space.postOperation({ type: 'expense', date: d, description: 'Dinner', amount: 180_000, accountId: c.card.id, categoryId: c.food.id });
    space.postOperation({ type: 'transfer', date: d, description: 'ATM', amount: 500_000, fromAccountId: c.bank.id, toAccountId: c.wallet.id });
    space.postOperation({ type: 'transfer', date: d, description: 'Card bill', amount: 180_000, fromAccountId: c.bank.id, toAccountId: c.card.id });
    const b = space.balances();
    // hand-computed: 10,000 + 85,000 − 2,450.50 − 5,000 − 1,800 = 85,749.50
    expect(b.get(c.bank.id)).toBe(8_574_950);
    expect(b.get(c.wallet.id)).toBe(500_000);
    expect(b.get(c.card.id)).toBe(0);
    expect(b.get(c.food.id)).toBe(425_050);
    expect(b.get(c.salary.id)).toBe(8_500_000);
    expect(b.get(c.equity.id)).toBe(1_000_000);
    expect(space.verifyIntegrity().ok).toBe(true);
  });

  it('never partially posts: a failing entry leaves nothing behind', () => {
    const before = space.listEntries().total;
    expect(() =>
      space.post({
        date: d,
        description: 'Broken',
        kind: 'general',
        currency: 'INR',
        lines: [
          { accountId: c.food.id, amount: 100 },
          { accountId: c.bank.id, amount: -99 },
        ],
      }),
    ).toThrow(LedgerError);
    expect(space.listEntries().total).toBe(before);
    expect(space.events().length).toBe(0);
  });

  it('emits exactly one domain event per posting, inside the same transaction', () => {
    const r = space.postOperation({ type: 'expense', date: d, description: 'Tea', amount: 2000, accountId: c.wallet.id, categoryId: c.food.id });
    const evs = space.events();
    expect(evs).toHaveLength(1);
    expect(evs[0]!.entryId).toBe(r.entry.id);
    expect(evs[0]!.payload).toMatchObject({ kind: 'expense', amount: 2000, from: { id: c.wallet.id }, to: { id: c.food.id } });
  });

  it('posted lines and entries are immutable at the database level', () => {
    const r = space.postOperation({ type: 'expense', date: d, description: 'Tea', amount: 2000, accountId: c.wallet.id, categoryId: c.food.id });
    expect(() => space.db.prepare('UPDATE journal_lines SET amount_minor = 1 WHERE entry_id = ?').run(r.entry.id)).toThrow(/immutable/);
    expect(() => space.db.prepare('DELETE FROM journal_lines WHERE entry_id = ?').run(r.entry.id)).toThrow(/cannot be deleted/);
    expect(() => space.db.prepare('UPDATE journal_entries SET description = ? WHERE id = ?').run('x', r.entry.id)).toThrow(/immutable/);
    expect(() => space.db.prepare('DELETE FROM journal_entries WHERE id = ?').run(r.entry.id)).toThrow();
    expect(() => space.db.prepare('DELETE FROM audit_log').run()).toThrow(/append-only/);
  });
});

describe('reversals', () => {
  it('reverses exactly once and restores balances', () => {
    const r = space.postOperation({ type: 'expense', date: d, description: 'Wrong', amount: 99_900, accountId: c.bank.id, categoryId: c.rent.id });
    const rev = space.reverse(r.entry.id, { date: '2026-04-11', reason: 'Typo' });
    expect(rev.entry.reversesId).toBe(r.entry.id);
    expect(space.entry(r.entry.id)!.reversedById).toBe(rev.entry.id);
    expect(space.balances().get(c.rent.id)).toBe(0);
    expect(space.balances().get(c.bank.id)).toBe(0);
    expect(() => space.reverse(r.entry.id, { date: d })).toThrow(/already been reversed/);
    expect(() => space.reverse(rev.entry.id, { date: d })).toThrow(/cannot itself be reversed/);
    expect(rev.event?.type).toBe('entry.reversed');
    const audit = space.auditLog({ entityId: rev.entry.id });
    expect(audit[0]!.action).toBe('entry.reversed');
  });
});

describe('idempotency', () => {
  const op = () => ({ type: 'expense' as const, date: d, description: 'Coffee', amount: 15000, accountId: c.bank.id, categoryId: c.food.id });

  it('a retried request (double-click / refresh / network retry) posts once', () => {
    const a = space.postOperation(op(), { idempotencyKey: 'req-123' });
    const b = space.postOperation(op(), { idempotencyKey: 'req-123' });
    const c2 = space.postOperation(op(), { idempotencyKey: 'req-123' });
    expect(a.replayed).toBe(false);
    expect(b.replayed).toBe(true);
    expect(c2.entry.id).toBe(a.entry.id);
    expect(space.listEntries().total).toBe(1);
    expect(space.events().length).toBe(1);
  });

  it('rejects reuse of a key for a different payload', () => {
    space.postOperation(op(), { idempotencyKey: 'req-9' });
    expect(() => space.postOperation({ ...op(), amount: 1 }, { idempotencyKey: 'req-9' })).toThrow(/different operation/);
  });

  it('failed requests do not burn the key', () => {
    expect(() => space.postOperation({ ...op(), categoryId: c.salary.id }, { idempotencyKey: 'k1' })).toThrow();
    expect(space.postOperation(op(), { idempotencyKey: 'k1' }).replayed).toBe(false);
  });

  it('concurrent submissions from separate connections post exactly once', async () => {
    const run = (key: string | null, n: number) =>
      new Promise<string[]>((resolve, reject) => {
        const w = new Worker(new URL('../helpers/concurrent-worker.ts', import.meta.url), {
          workerData: { path: space.path, bankId: c.bank.id, foodId: c.food.id, key, n },
        });
        w.once('message', resolve);
        w.once('error', reject);
      });
    const results = await Promise.all([run('same-key', 1), run('same-key', 1), run('same-key', 1), run('same-key', 1)]);
    const ids = new Set(results.flat());
    expect(ids.size).toBe(1);
    expect(space.listEntries().total).toBe(1);
    // and unkeyed concurrent writers serialize without losing or corrupting entries
    await Promise.all([run(null, 20), run(null, 20), run(null, 20)]);
    expect(space.listEntries().total).toBe(61);
    expect(space.balances().get(c.food.id)).toBe(61 * 15000);
    expect(space.verifyIntegrity().ok).toBe(true);
    const seqs = space.listEntries({ limit: 500 }).entries.map((e) => e.seq);
    expect(new Set(seqs).size).toBe(61);
  });
});

describe('queries', () => {
  it('filters by account, search and date and paginates', () => {
    for (let i = 1; i <= 30; i++) {
      space.postOperation({
        type: 'expense',
        date: `2026-04-${String(i).padStart(2, '0')}`,
        description: i % 2 ? 'Odd lunch' : 'Even dinner_x',
        amount: i * 100,
        accountId: i % 3 ? c.bank.id : c.wallet.id,
        categoryId: c.food.id,
      });
    }
    expect(space.listEntries({ accountId: c.wallet.id }).total).toBe(10);
    expect(space.listEntries({ search: 'dinner_' }).total).toBe(15);
    expect(space.listEntries({ search: '%' }).total).toBe(0);
    expect(space.listEntries({ from: '2026-04-10', to: '2026-04-19' }).total).toBe(10);
    const page = space.listEntries({ limit: 7, offset: 7 });
    expect(page.entries).toHaveLength(7);
    expect(page.entries[0]!.date).toBe('2026-04-23');
  });

  it('reconciliation tracks cleared balances without mutating lines', () => {
    const r = space.postOperation({ type: 'income', date: d, description: 'Pay', amount: 50_000, accountId: c.bank.id, categoryId: c.salary.id });
    space.postOperation({ type: 'expense', date: d, description: 'Fee', amount: 1_000, accountId: c.bank.id, categoryId: c.food.id });
    const line = r.entry.lines.find((l) => l.accountId === c.bank.id)!;
    space.setReconciliation([line.id], 'reconciled', '2026-04-30');
    const s = space.reconciliationSummary(c.bank.id);
    expect(s).toMatchObject({ reconciled: 50_000, cleared: 0, uncleared: -1_000, total: 49_000, unclearedCount: 1 });
    expect(space.entry(r.entry.id)!.lines.find((l) => l.id === line.id)!.reconciliation).toBe('reconciled');
  });
});

describe('restart durability', () => {
  it('entries, events and idempotency keys survive a restart; a post-restart retry does not repost', async () => {
    const { openSpace } = await import('../../src/db/index.ts');
    const op = { type: 'expense' as const, date: d, description: 'Before restart', amount: 7_700, accountId: c.bank.id, categoryId: c.food.id };
    const first = space.postOperation(op, { idempotencyKey: 'restart-key-1' });
    const path = space.path;
    space.close();
    const reopened = openSpace(path);
    try {
      expect(reopened.entry(first.entry.id)?.gross).toBe(7_700);
      expect(reopened.events().map((e) => e.id)).toContain(first.event!.id);
      const retry = reopened.postOperation(op, { idempotencyKey: 'restart-key-1' });
      expect(retry.replayed).toBe(true);
      expect(retry.entry.id).toBe(first.entry.id);
      expect(reopened.listEntries().total).toBe(1);
      expect(reopened.verifyIntegrity().ok).toBe(true);
    } finally {
      reopened.close();
      space = openSpace(path); // let afterEach clean up normally
    }
  });
});
