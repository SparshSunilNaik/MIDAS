/**
 * Upgrade verification against GENUINE v0.9.0 artefacts (tests/fixtures/v0.9.0, produced by
 * running the v0.9.0 tag's own code — see the header of expected.json). Synthetic data only.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { computeChecksum, restoreBackup, validateBackup } from '../../src/db/backup.ts';
import { openSpace } from '../../src/db/index.ts';
import { budgetStatus, listGoals, listRecurring } from '../../src/db/planning.ts';
import { portfolioSummary } from '../../src/db/portfolio.ts';
import type { Space } from '../../src/db/space.ts';
import { createApp, COOKIE } from '../../src/server/app.ts';
import { SystemStore } from '../../src/server/system.ts';

const FX = join(import.meta.dirname, '../fixtures/v0.9.0');
const expected = JSON.parse(readFileSync(join(FX, 'expected.json'), 'utf8'));
const dirs: string[] = [];
const spaces: Space[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'midas-mig-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const s of spaces.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Rebuild a v0.9.0 (schema v1) database file from its SQL dump, then open it with the CURRENT code. */
function upgrade(name: 'showcase' | 'personal'): Space {
  const path = join(tmp(), `${name}.db`);
  const raw = new DatabaseSync(path);
  raw.exec(readFileSync(join(FX, `${name}.sql`), 'utf8'));
  expect((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(1);
  raw.close();
  const s = openSpace(path);
  spaces.push(s);
  return s;
}

const count = (s: Space, t: string) => (s.db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get() as { n: number }).n;

describe.each(['showcase', 'personal'] as const)('upgrading the v0.9.0 %s space', (name) => {
  const exp = expected[name];
  it('migrates to schema v2 additively and preserves every value', () => {
    const s = upgrade(name);
    expect((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(2);
    // ledger, events, audit, idempotency, reconciliation … all row counts unchanged
    for (const [t, n] of Object.entries(exp.counts as Record<string, number>)) expect(count(s, t), t).toBe(n);
    expect(Object.fromEntries(s.balances())).toEqual(exp.balances);
    expect(s.latestEventSeq()).toBe(exp.lastEventSeq);
    expect(s.verifyIntegrity()).toEqual({ ok: true, problems: [] });
    expect(budgetStatus(s, '2026-12').map((b) => ({ categoryId: b.categoryId, base: b.base, carry: b.carry, available: b.available, spent: b.spent, status: b.status }))).toEqual(exp.budgets);
    const goals = listGoals(s, true, expected.today);
    expect(goals.map((g) => ({ id: g.id, allocated: g.allocated, target: g.target, stage: g.stage }))).toEqual(exp.goals);
    expect(goals.every((g) => g.theme === 'auto')).toBe(true); // new column defaults
    expect(listRecurring(s).map((r) => ({ id: r.id, nextDue: r.nextDue, autoPost: r.autoPost, active: r.active }))).toEqual(exp.recurring);
    expect(s.db.prepare('SELECT id, status, posted_count, duplicate_count FROM import_batches ORDER BY id').all().map((r) => ({ ...r }))).toEqual(exp.imports);
    const p = portfolioSummary(s, expected.today);
    expect({ marketValue: p.marketValue, realized: p.realized }).toEqual(exp.portfolio);
    expect(count(s, 'templates')).toBe(0);
    // posted history is still immutable after the upgrade
    expect(() => s.db.prepare('UPDATE journal_lines SET amount_minor = 1').run()).toThrow(/immutable/);
    // reopening is a no-op (idempotent migration)
    const path = s.path;
    s.close();
    spaces.pop();
    const again = openSpace(path);
    spaces.push(again);
    expect(Object.fromEntries(again.balances())).toEqual(exp.balances);
  });
});

describe('v0.9.0 backups', () => {
  const backupText = readFileSync(join(FX, 'personal-backup.json'), 'utf8');

  it('a genuine v0.9.0 backup validates and restores into a new space with identical balances', () => {
    const v = validateBackup(backupText);
    expect(v.backup.schemaVersion).toBe(1);
    const target = join(tmp(), 'restored.db');
    const r = restoreBackup(backupText, target);
    expect(r.balancesVerified).toBe(true);
    const s = openSpace(target);
    spaces.push(s);
    expect(Object.fromEntries(s.balances())).toEqual(expected.personal.balances);
    expect((s.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(2);
    expect(listGoals(s, true).map((g) => g.allocated)).toEqual(expected.personal.goals.map((g: { allocated: number }) => g.allocated));
    expect(s.verifyIntegrity().ok).toBe(true);
  });

  const tamper = (fn: (tables: Record<string, Record<string, unknown>[]>) => void) => {
    const b = JSON.parse(backupText);
    fn(b.tables);
    b.checksum = computeChecksum(b.tables); // re-sign so only the semantic checks can catch it
    return b;
  };

  const cases: [string, () => unknown, RegExp][] = [
    ['truncated JSON', () => backupText.slice(0, backupText.length / 2), /not valid JSON/],
    ['wrong checksum', () => ({ ...JSON.parse(backupText), checksum: 'a'.repeat(64) }), /Checksum mismatch/],
    ['injected unknown column', () => tamper((t) => { t.accounts![0]!.evil = 'x'; }), /Unknown column/],
    ['unknown table', () => tamper((t) => { t.sqlite_master = []; }), /Unknown table/],
    ['giant string', () => tamper((t) => { t.accounts![0]!.name = 'x'.repeat(1_000_001); }), /invalid/],
    ['unbalanced entry', () => tamper((t) => { (t.journal_lines![0] as { amount_minor: number }).amount_minor += 1; }), /unbalanced|gross/],
    ['line referencing a missing account', () => tamper((t) => { t.journal_lines![0]!.account_id = 'acc_DOES_NOT_EXIST'; }), /missing account/],
    ['non-finite number', () => JSON.parse(backupText.replace('"gross_minor":', '"gross_minor": 1e999, "x":')), /invalid|Unknown|non-finite/],
    ['newer schema', () => ({ ...JSON.parse(backupText), schemaVersion: 99 }), /newer MIDAS/],
  ];
  for (const [label, make, msg] of cases) {
    it(`rejects ${label} and leaves no database file behind`, () => {
      const target = join(tmp(), 'bad.db');
      expect(() => restoreBackup(make(), target)).toThrow(msg);
      expect(existsSync(target)).toBe(false);
      expect(existsSync(`${target}-wal`)).toBe(false);
    });
  }

  // Audit finding (low): `__proto__` keys are currently dropped silently rather than rejected —
  // they never reach Object.prototype and never reach the database. Either outcome below is
  // safe; rejecting them outright is the recommended hardening (reported to the backup owner).
  for (const [label, text] of [
    ['table-level', backupText.replace('"tables":{', '"tables":{"__proto__":[{"polluted":"yes"}],')],
    ['row-level', backupText.replace(/"accounts":\[\{/, '"accounts":[{"__proto__":{"polluted":"yes"},')],
  ] as const) {
    it(`${label} __proto__ keys never pollute prototypes or alter restored data`, () => {
      const target = join(tmp(), 'proto.db');
      let restored = false;
      try {
        restoreBackup(text, target);
        restored = true;
      } catch {
        expect(existsSync(target)).toBe(false);
      }
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.prototype).not.toHaveProperty('polluted');
      if (restored) {
        const s = openSpace(target);
        spaces.push(s);
        expect(Object.fromEntries(s.balances())).toEqual(expected.personal.balances);
        expect(s.db.prepare("SELECT COUNT(*) n FROM accounts WHERE name = 'yes'").get()).toEqual({ n: 0 });
      }
    });
  }

  it('a failed restore through the HTTP route registers no space and leaves no file', async () => {
    const dataDir = tmp();
    const system = new SystemStore(dataDir);
    try {
      await system.createProfile('Fixture', 'fixture passphrase');
      system.registerSpace({ id: 'showcase', name: 'Showcase', kind: 'showcase', baseCurrency: 'INR' });
      const { token, session } = system.createSession('showcase');
      const app = createApp({ system, port: 4999, setupCode: () => null, webDist: join(dataDir, 'no-web') });
      const before = system.spaces().length;
      const others = () => readdirSync(join(dataDir, 'spaces')).filter((f) => !f.startsWith('showcase')).sort();
      const filesBefore = others();
      const bad = tamper((t) => { (t.journal_lines![0] as { amount_minor: number }).amount_minor += 1; });
      // app.request has no Node socket; provide the bindings getConnInfo reads
      const env = { incoming: { socket: { remoteAddress: '127.0.0.1', remotePort: 50000, remoteFamily: 'IPv4' } } };
      const res = await app.request('http://127.0.0.1:4999/api/backup/restore', {
        method: 'POST',
        headers: { Host: '127.0.0.1:4999', 'Content-Type': 'application/json', Cookie: `${COOKIE}=${token}`, 'X-MIDAS-CSRF': session.csrf },
        body: JSON.stringify({ name: 'Should fail', backup: bad }),
      }, env);
      expect(res.status, await res.clone().text()).toBe(400);
      expect(system.spaces().length).toBe(before);
      expect(others()).toEqual(filesBefore); // no restored-space file left behind
      // and a valid v0.9.0 backup restores through the same route
      const ok = await app.request('http://127.0.0.1:4999/api/backup/restore', {
        method: 'POST',
        headers: { Host: '127.0.0.1:4999', 'Content-Type': 'application/json', Cookie: `${COOKIE}=${token}`, 'X-MIDAS-CSRF': session.csrf },
        body: JSON.stringify({ name: 'Restored fixture', backup: JSON.parse(backupText) }),
      }, env);
      expect(ok.status).toBe(201);
      expect(system.spaces().length).toBe(before + 1);
    } finally {
      system.close();
    }
  });
});
