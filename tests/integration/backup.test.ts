import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeChecksum, createBackup, restoreBackup, serializeBackup, validateBackup } from '../../src/db/backup.ts';
import { commitImport } from '../../src/db/imports.ts';
import { openSpace } from '../../src/db/index.ts';
import { createGoal, moveGoal, setBudget } from '../../src/db/planning.ts';
import type { Space } from '../../src/db/space.ts';
import { basicChart, tempSpace } from '../helpers/space.ts';

const FIXTURE = readFileSync(new URL('../fixtures/synthetic-bank.csv', import.meta.url), 'utf8');

let t: ReturnType<typeof tempSpace>;
let space: Space;
let c: ReturnType<typeof basicChart>;

beforeEach(() => {
  t = tempSpace();
  space = t.space;
  c = basicChart(space);
  const misc = space.createAccount({ name: 'Uncategorized', type: 'expense' });
  space.postOperation({ type: 'opening', date: '2026-02-28', description: 'Opening', amount: 1_000_000, accountId: c.bank.id, equityId: c.equity.id });
  commitImport(
    space,
    {
      fileName: 'synthetic-bank.csv',
      text: FIXTURE,
      accountId: c.bank.id,
      mapping: { date: 'Date', description: 'Description', debit: 'Debit', credit: 'Credit', externalId: 'Reference', dateFormat: 'DD/MM/YYYY' },
      defaultIncomeCategoryId: c.salary.id,
      defaultExpenseCategoryId: misc.id,
    },
    { confirm: true },
  );
  const r = space.postOperation({ type: 'expense', date: '2026-03-30', description: 'Mistake', amount: 999, accountId: c.wallet.id, categoryId: c.food.id });
  space.reverse(r.entry.id, { date: '2026-03-30' });
  const line = space.listEntries({ limit: 1 }).entries[0]!.lines[0]!;
  space.setReconciliation([line.id], 'cleared', '2026-03-31');
  setBudget(space, { categoryId: c.food.id, month: '2026-03', amount: 1_000_000, rollover: true });
  const g = createGoal(space, { name: 'Moon trip', target: 5_000_000, accountId: c.bank.id });
  moveGoal(space, g.id, { amount: 250_000, date: '2026-03-31' });
});
afterEach(() => t.cleanup());

const reparse = (b: unknown) => JSON.parse(JSON.stringify(b));

describe('backup and restore', () => {
  it('round-trips into a scratch file with identical balances, counts and integrity', () => {
    const backup = createBackup(space);
    expect(backup.tables.idempotency).toBeUndefined();
    const target = join(t.dir, 'restored.db');
    const res = restoreBackup(serializeBackup(backup), target);
    expect(res).toMatchObject({ balancesVerified: true, entries: space.listEntries().total });
    const restored = openSpace(target);
    try {
      expect(restored.listEntries().total).toBe(space.listEntries().total);
      expect([...restored.balances()]).toEqual([...space.balances()]);
      expect(restored.verifyIntegrity()).toEqual({ ok: true, problems: [] });
      expect(restored.baseCurrency).toBe('INR');
      expect(restored.reconciliationSummary(c.bank.id)).toEqual(space.reconciliationSummary(c.bank.id));
      const events = restored.events(0, 500);
      expect(events.at(-1)!.type).toBe('space.restored');
      expect(events.length).toBe(space.events(0, 500).length + 1);
      expect(restored.auditLog({ limit: 1 })[0]!.action).toBe('space.restored');
      // immutability triggers survive restore
      expect(() => restored.db.prepare('DELETE FROM journal_lines').run()).toThrow();
      // seq continuity: new postings append after restored ones
      const next = restored.postOperation({ type: 'expense', date: '2026-04-01', description: 'After restore', amount: 100, accountId: c.bank.id, categoryId: c.food.id });
      expect(next.entry.seq).toBe(space.listEntries().total + 1);
    } finally {
      restored.close();
    }
  });

  it('refuses to overwrite an existing file', () => {
    const target = join(t.dir, 'exists.db');
    writeFileSync(target, 'precious');
    expect(() => restoreBackup(createBackup(space), target)).toThrow(/never overwrites/);
    expect(readFileSync(target, 'utf8')).toBe('precious');
    expect(() => restoreBackup(createBackup(space), space.path)).toThrow(/never overwrites/);
  });

  it('rejects a tampered checksum', () => {
    const b = reparse(createBackup(space));
    b.tables.journal_lines[0].amount_minor += 1;
    expect(() => validateBackup(b)).toThrow(/Checksum mismatch/);
    const target = join(t.dir, 'x.db');
    expect(() => restoreBackup(b, target)).toThrow();
    expect(existsSync(target)).toBe(false);
  });

  it('rejects an unbalanced entry even with a recomputed checksum', () => {
    const b = reparse(createBackup(space));
    b.tables.journal_lines[0].amount_minor += 1;
    b.checksum = computeChecksum(b.tables);
    expect(() => validateBackup(b)).toThrow(/unbalanced/);
  });

  it('rejects unknown columns and tables (no untrusted SQL identifiers)', () => {
    const b = reparse(createBackup(space));
    b.tables.accounts[0]['name"); DROP TABLE accounts; --'] = 'x';
    b.checksum = computeChecksum(b.tables);
    expect(() => validateBackup(b)).toThrow(/Unknown column/);
    const b2 = reparse(createBackup(space));
    b2.tables.idempotency = [];
    b2.checksum = computeChecksum(b2.tables);
    expect(() => validateBackup(b2)).toThrow(/Unknown table/);
  });

  it('rejects malformed input: bad JSON, wrong format, nested objects, newer schema, missing accounts', () => {
    expect(() => validateBackup('{not json')).toThrow(/not valid JSON/);
    expect(() => validateBackup({ format: 'other' })).toThrow(/structure/);
    const b = reparse(createBackup(space));
    b.tables.meta[0].value = { evil: true };
    b.checksum = computeChecksum(b.tables);
    expect(() => validateBackup(b)).toThrow(/structure/);
    const b3 = reparse(createBackup(space));
    b3.schemaVersion = 999;
    expect(() => validateBackup(b3)).toThrow(/newer MIDAS/);
    const b4 = reparse(createBackup(space));
    b4.tables.accounts = b4.tables.accounts.filter((a: { id: string }) => a.id !== c.food.id);
    b4.checksum = computeChecksum(b4.tables);
    expect(() => validateBackup(b4)).toThrow(/missing account/);
  });

  it('removes the partial file when the database rejects the data', () => {
    const b = reparse(createBackup(space));
    b.tables.budgets.push({ ...b.tables.budgets[0] }); // duplicate primary key
    b.checksum = computeChecksum(b.tables);
    const target = join(t.dir, 'partial.db');
    expect(() => restoreBackup(b, target)).toThrow();
    expect(existsSync(target)).toBe(false);
    expect(existsSync(`${target}-wal`)).toBe(false);
  });
});
