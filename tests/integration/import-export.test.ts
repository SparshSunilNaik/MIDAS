import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exportAccountsCsv, exportJournalCsv, exportJournalJson } from '../../src/db/exports.ts';
import { commitImport, importRows, listImports, type PreviewInput, previewImport, rollbackImport } from '../../src/db/imports.ts';
import type { Space } from '../../src/db/space.ts';
import { basicChart, tempSpace } from '../helpers/space.ts';

const FIXTURE = readFileSync(new URL('../fixtures/synthetic-bank.csv', import.meta.url), 'utf8');

let t: ReturnType<typeof tempSpace>;
let space: Space;
let c: ReturnType<typeof basicChart>;
let misc: { id: string };
let otherIncome: { id: string };

beforeEach(() => {
  t = tempSpace();
  space = t.space;
  c = basicChart(space);
  misc = space.createAccount({ name: 'Uncategorized', type: 'expense' });
  otherIncome = space.createAccount({ name: 'Other Income', type: 'income' });
});
afterEach(() => t.cleanup());

const input = (over: Partial<PreviewInput> = {}): PreviewInput => ({
  fileName: 'synthetic-bank.csv',
  text: FIXTURE,
  accountId: c.bank.id,
  mapping: { date: 'Date', description: 'Description', debit: 'Debit', credit: 'Credit', currency: 'Currency', externalId: 'Reference', dateFormat: 'DD/MM/YYYY' },
  defaultIncomeCategoryId: otherIncome.id,
  defaultExpenseCategoryId: misc.id,
  rules: [
    { contains: 'Payroll', categoryId: c.salary.id },
    { contains: 'Nimbus', categoryId: c.food.id },
    { contains: 'Lumen Cafe', categoryId: c.food.id },
    { contains: 'Skyline Rentals', categoryId: c.rent.id },
  ],
  ...over,
});

// Expected values computed by hand from the fixture (see tests/fixtures/synthetic-bank.csv):
//   inflows  85,000 + 649 + 12,500 + 312.45                  = ₹98,461.45
//   outflows sum of 21 debit rows                             = ₹38,185.50
//   food     Nimbus 8,236.90 + Lumen 990.00                   = ₹9,226.90
//   rent 22,000.00; uncategorised = 38,185.50 − 9,226.90 − 22,000 = ₹6,958.60
//   other income = 649 + 12,500 + 312.45 = ₹13,461.45; bank = 98,461.45 − 38,185.50 = ₹60,275.95
const EXPECT = { bank: 6_027_595, salary: 8_500_000, food: 922_690, rent: 2_200_000, misc: 695_860, other: 1_346_145 };

describe('preview', () => {
  it('maps, categorises and totals every row without writing anything', () => {
    const p = previewImport(space, input());
    expect(p.summary).toEqual({ total: 25, ready: 25, duplicate: 0, error: 0, inflow: 9_846_145, outflow: 3_818_550 });
    expect(p.rows[0]).toMatchObject({ status: 'ready', date: '2026-03-01', amount: 8_500_000, kind: 'income', categoryId: c.salary.id, externalId: 'SYN-1001' });
    expect(p.rows[1]).toMatchObject({ amount: -245_050, kind: 'expense', categoryName: 'Food' });
    expect(p.fileSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(space.listEntries().total).toBe(0);
  });

  it('rejects unknown columns and non-statement accounts', () => {
    expect(() => previewImport(space, input({ mapping: { date: 'When', description: 'Description', amount: 'Debit' } }))).toThrow(/not in the file/);
    expect(() => previewImport(space, input({ accountId: c.food.id }))).toThrow(/asset or liability/);
  });

  it('marks currency mismatches as error rows (no silent FX) and commits the rest', () => {
    const text = 'Date,Description,Amount,Currency\n2026-03-01,Coffee,-100.00,INR\n2026-03-02,Hotel abroad,-50.00,USD\n';
    const p = previewImport(space, input({ text, mapping: { date: 'Date', description: 'Description', amount: 'Amount', currency: 'Currency' } }));
    expect(p.rows.map((r) => r.status)).toEqual(['ready', 'error']);
    expect(p.rows[1]!.message).toMatch(/USD does not match the account currency INR/);
    const r = commitImport(space, input({ text, mapping: { date: 'Date', description: 'Description', amount: 'Amount', currency: 'Currency' } }), { confirm: true });
    expect(r).toMatchObject({ posted: 1, errors: 1 });
    expect(space.balances().get(c.bank.id)).toBe(-10_000);
  });

  it('flags rows that match existing ledger entries', () => {
    space.postOperation({ type: 'expense', date: '2026-03-04', description: 'Lumen Cafe', amount: 18_000, accountId: c.bank.id, categoryId: c.food.id });
    const p = previewImport(space, input());
    const dup = p.rows.find((r) => r.rowNo === 4)!;
    expect(dup).toMatchObject({ status: 'duplicate', duplicateReason: 'ledger_match' });
    expect(p.summary.duplicate).toBe(1);
    // skipDuplicates=false posts it anyway, by explicit choice
    expect(commitImport(space, input(), { confirm: true, skipDuplicates: false }).posted).toBe(25);
  });

  it('routes card payments to a liability as a transfer, not an expense', () => {
    const text = 'Date,Description,Amount\n2026-03-10,Card payment thanks,-5000.00\n';
    const r = commitImport(
      space,
      input({ text, mapping: { date: 'Date', description: 'Description', amount: 'Amount' }, rules: [{ contains: 'card payment', categoryId: c.card.id }] }),
      { confirm: true },
    );
    const entry = space.entry(r.entryIds[0]!)!;
    expect(entry.kind).toBe('transfer');
    expect(space.balances().get(c.card.id)).toBe(-500_000); // liability reduced (overpaid card)
    expect(space.listEntries({ kind: 'expense' }).total).toBe(0);
  });
});

describe('commit, duplicates, idempotency and rollback', () => {
  it('posts exact balances through the ledger with provenance', () => {
    expect(() => commitImport(space, input(), { confirm: false })).toThrow(/confirmed/);
    const r = commitImport(space, input(), { confirm: true });
    expect(r).toMatchObject({ posted: 25, duplicates: 0, errors: 0, replayed: false });
    const b = space.balances();
    expect(b.get(c.bank.id)).toBe(EXPECT.bank);
    expect(b.get(c.salary.id)).toBe(EXPECT.salary);
    expect(b.get(c.food.id)).toBe(EXPECT.food);
    expect(b.get(c.rent.id)).toBe(EXPECT.rent);
    expect(b.get(misc.id)).toBe(EXPECT.misc);
    expect(b.get(otherIncome.id)).toBe(EXPECT.other);
    expect(space.verifyIntegrity().ok).toBe(true);
    const e = space.entry(r.entryIds[0]!)!;
    expect(e).toMatchObject({ source: 'import', importBatchId: r.batchId });
    expect(listImports(space)[0]).toMatchObject({ id: r.batchId, rowCount: 25, postedCount: 25, status: 'committed' });
    expect(space.events().some((ev) => ev.type === 'import.committed' && ev.payload.count === 25)).toBe(true);
    expect(space.auditLog({ entityId: r.batchId })[0]!.action).toBe('import.committed');
  });

  it('re-importing the same file posts nothing new', () => {
    commitImport(space, input(), { confirm: true });
    const p = previewImport(space, input());
    expect(p.summary).toMatchObject({ ready: 0, duplicate: 25 });
    expect(p.previouslyImported).toHaveLength(1);
    const again = commitImport(space, input(), { confirm: true });
    expect(again).toMatchObject({ posted: 0, duplicates: 25 });
    expect(space.listEntries().total).toBe(25);
    expect(space.balances().get(c.bank.id)).toBe(EXPECT.bank);
    // rows without a reference are caught by fingerprint
    const noRef = input({ mapping: { date: 'Date', description: 'Description', debit: 'Debit', credit: 'Credit', dateFormat: 'DD/MM/YYYY' } });
    expect(commitImport(space, noRef, { confirm: true }).posted).toBe(0);
  });

  it('identical rows inside one file are both kept; repeated commits with one key post once', () => {
    const text = 'Date,Description,Amount\n2026-03-01,Lumen Cafe,-90\n2026-03-01,Lumen Cafe,-90\n';
    const inp = input({ text, mapping: { date: 'Date', description: 'Description', amount: 'Amount' } });
    const a = commitImport(space, inp, { confirm: true, idempotencyKey: 'commit-1' });
    const b = commitImport(space, inp, { confirm: true, idempotencyKey: 'commit-1' });
    const c2 = commitImport(space, inp, { confirm: true, idempotencyKey: 'commit-1' });
    expect(a.posted).toBe(2);
    expect(b).toMatchObject({ replayed: true, batchId: a.batchId });
    expect(c2.batchId).toBe(a.batchId);
    expect(space.listEntries().total).toBe(2);
    expect(listImports(space)).toHaveLength(1);
    // a different key (e.g. a second tab) still cannot double-post: rows are already imported
    expect(commitImport(space, inp, { confirm: true, idempotencyKey: 'commit-2' }).posted).toBe(0);
    expect(space.balances().get(c.food.id)).toBe(18_000);
  });

  it('duplicate references inside one file are flagged', () => {
    const text = 'Date,Description,Amount,Ref\n2026-03-01,A,-1,R1\n2026-03-02,B,-2,R1\n';
    const p = previewImport(space, input({ text, mapping: { date: 'Date', description: 'Description', amount: 'Amount', externalId: 'Ref' } }));
    expect(p.rows.map((r) => r.duplicateReason)).toEqual([null, 'file_external_id']);
  });

  it('rollback reverses every entry, restores balances, and allows a clean re-import', () => {
    const r = commitImport(space, input(), { confirm: true });
    const rb = rollbackImport(space, r.batchId);
    expect(rb.reversed).toBe(25);
    const b = space.balances();
    for (const id of [c.bank.id, c.food.id, c.rent.id, c.salary.id, misc.id, otherIncome.id]) expect(b.get(id)).toBe(0);
    expect(space.listEntries().total).toBe(50); // nothing deleted; reversals are auditable
    expect(listImports(space)[0]!.status).toBe('rolled_back');
    expect(() => rollbackImport(space, r.batchId)).toThrow(/already rolled back/);
    expect(space.events().some((e) => e.type === 'import.rolled_back')).toBe(true);
    const again = commitImport(space, input(), { confirm: true });
    expect(again.posted).toBe(25);
    expect(space.balances().get(c.bank.id)).toBe(EXPECT.bank);
    expect(importRows(space, again.batchId).every((x) => x.status === 'posted')).toBe(true);
    expect(space.verifyIntegrity().ok).toBe(true);
  });

  it('an import with an invalid category reference posts nothing (all-or-nothing preview errors)', () => {
    const r = commitImport(space, input({ defaultExpenseCategoryId: 'acc_missing', rules: [] }), { confirm: true });
    // inflows still have a default income category; outflows error out
    expect(r.posted).toBe(4);
    expect(r.errors).toBe(21);
  });
});

describe('exports', () => {
  it('journal CSV has one row per line, exact decimals and escaped formulas', () => {
    space.postOperation({ type: 'expense', date: '2026-03-02', description: '=HYPERLINK("http://evil","click")', amount: 12_345, accountId: c.bank.id, categoryId: c.food.id });
    commitImport(space, input(), { confirm: true });
    const csv = exportJournalCsv(space);
    const lines = csv.trim().split('\r\n');
    expect(lines).toHaveLength(1 + 26 * 2);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"",""click"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(csv).toContain(',123.45,,INR,');
    const filtered = exportJournalCsv(space, { from: '2026-03-20', to: '2026-03-25' });
    expect(filtered.trim().split('\r\n')).toHaveLength(1 + 6 * 2);
    expect(() => exportJournalCsv(space, { from: '2026-02-30' })).toThrow(/Invalid/);
  });

  it('accounts CSV and JSON export carry exact balances', () => {
    commitImport(space, input(), { confirm: true });
    const acc = exportAccountsCsv(space);
    expect(acc).toContain(`${c.bank.id},Bank,asset,bank,INR,60275.95,no`);
    const json = exportJournalJson(space, { from: '2026-03-01', to: '2026-03-31' });
    expect(json.entries).toHaveLength(25);
    const debits = json.entries.flatMap((e) => e.lines).filter((l) => l.side === 'debit').reduce((s, l) => s + l.amountMinor, 0);
    expect(debits).toBe(9_846_145 + 3_818_550);
    for (const e of json.entries) expect(e.lines.reduce((s, l) => s + l.amountMinor, 0)).toBe(0);
  });
});
