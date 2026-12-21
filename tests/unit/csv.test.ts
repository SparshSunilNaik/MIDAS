import { describe, expect, it } from 'vitest';
import {
  applyRules,
  CSV_LIMITS,
  csvEscapeCell,
  fingerprint,
  guessMapping,
  type ImportMapping,
  ImportMappingSchema,
  normalizeRow,
  parseCsv,
  parseDateWithFormat,
  parseStatementAmount,
  safeFileName,
  toCsv,
} from '../../src/core/csv.ts';
import type { LedgerError } from '../../src/core/ledger.ts';

const map = (m: object): ImportMapping => ImportMappingSchema.parse({ date: 'Date', description: 'Desc', ...m });
const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as LedgerError).code;
  }
  return null;
};

describe('parseCsv', () => {
  it('parses quoted Indian amounts and strips a BOM', () => {
    const p = parseCsv('\uFEFFDate,Desc,Amount\n2026-01-05,"Nimbus, Grocers","1,23,456.78"\n');
    expect(p.headers).toEqual(['Date', 'Desc', 'Amount']);
    expect(p.rows[0]).toMatchObject({ Date: '2026-01-05', Desc: 'Nimbus, Grocers', Amount: '1,23,456.78' });
  });
  it('treats cells as inert text — no type coercion or evaluation', () => {
    const p = parseCsv('Date,Desc,Amount\n2026-01-05,=1+1,0012\n');
    expect(p.rows[0]!.Desc).toBe('=1+1');
    expect(p.rows[0]!.Amount).toBe('0012');
  });
  it('reports misaligned rows as row errors instead of crashing', () => {
    const p = parseCsv('Date,Desc,Amount\n2026-01-05,ok,1\n2026-01-06,missing\n2026-01-07,extra,1,2\n2026-01-08,trailing,3,,\n');
    expect(p.rows).toHaveLength(4);
    expect([...p.rowErrors.keys()]).toEqual([2, 3]);
  });
  it('enforces limits', () => {
    expect(codeOf(() => parseCsv('a,b\n' + 'x'.repeat(CSV_LIMITS.maxBytes)))).toBe('file_too_large');
    expect(codeOf(() => parseCsv(Array.from({ length: 61 }, (_, i) => `c${i}`).join(',') + '\n'))).toBe('too_many_columns');
    expect(codeOf(() => parseCsv('a,b\n' + 'y'.repeat(2001) + ',1\n'))).toBe('cell_too_large');
    expect(codeOf(() => parseCsv('a\n' + '1\n'.repeat(CSV_LIMITS.maxRows + 1)))).toBe('too_many_rows');
    expect(codeOf(() => parseCsv('a,b\n\u0000\u0001,2'))).toBe('binary_content');
    expect(codeOf(() => parseCsv('   \n'))).toBe('empty_file');
    expect(codeOf(() => parseCsv('a,A\n1,2\n'))).toBe('duplicate_header');
  });
});

describe('mapping validation', () => {
  it('requires exactly one amount strategy', () => {
    expect(ImportMappingSchema.safeParse({ date: 'D', description: 'X' }).success).toBe(false);
    expect(ImportMappingSchema.safeParse({ date: 'D', description: 'X', amount: 'A', debit: 'Dr', credit: 'Cr' }).success).toBe(false);
    expect(ImportMappingSchema.safeParse({ date: 'D', description: 'X', debit: 'Dr' }).success).toBe(false);
    expect(ImportMappingSchema.safeParse({ date: 'D', description: 'X', amount: 'A' }).success).toBe(true);
    expect(ImportMappingSchema.safeParse({ date: 'D', description: 'X', debit: 'Dr', credit: 'Cr' }).success).toBe(true);
  });
});

describe('normalizeRow', () => {
  it('signed amounts, positive = inflow', () => {
    const r = normalizeRow({ Date: '2026-03-01', Desc: ' Pay  day ', Amt: '1,23,456.78' }, 1, map({ amount: 'Amt' }), 'INR');
    expect(r).toEqual({ ok: true, row: { rowNo: 1, date: '2026-03-01', description: 'Pay day', amount: 12345678, currency: 'INR', categoryHint: null, externalId: null } });
  });
  it('positive_is_outflow flips the sign; parentheses and trailing minus are negative', () => {
    const m = map({ amount: 'Amt', amountSign: 'positive_is_outflow' });
    expect(normalizeRow({ Date: '2026-03-01', Desc: 'x', Amt: '250.00' }, 1, m, 'INR')).toMatchObject({ row: { amount: -25000 } });
    expect(parseStatementAmount('(1,200.50)', 'INR')).toBe(-120050);
    expect(parseStatementAmount('75.25-', 'INR')).toBe(-7525);
    expect(parseStatementAmount('-₹ 9.99', 'INR')).toBe(-999);
    expect(parseStatementAmount('1.234,56', 'EUR', ',')).toBe(123456);
  });
  it('split debit/credit columns follow bank-statement convention', () => {
    const m = map({ debit: 'Dr', credit: 'Cr', dateFormat: 'DD/MM/YYYY' });
    expect(normalizeRow({ Date: '05/03/2026', Desc: 'Rent', Dr: '22,000.00', Cr: '' }, 4, m, 'INR')).toMatchObject({ row: { date: '2026-03-05', amount: -2200000 } });
    expect(normalizeRow({ Date: '1/3/2026', Desc: 'Pay', Dr: '', Cr: '85,000' }, 5, m, 'INR')).toMatchObject({ row: { date: '2026-03-01', amount: 8500000 } });
    expect(normalizeRow({ Date: '05/03/2026', Desc: 'x', Dr: '', Cr: '' }, 6, m, 'INR')).toMatchObject({ ok: false, rowNo: 6 });
  });
  it('direction column', () => {
    const m = map({ amount: 'Amt', direction: { column: 'Dir', debitValues: ['DR', 'out'], creditValues: ['CR'] } });
    expect(normalizeRow({ Date: '2026-03-01', Desc: 'x', Amt: '10', Dir: 'dr' }, 1, m, 'INR')).toMatchObject({ row: { amount: -1000 } });
    expect(normalizeRow({ Date: '2026-03-01', Desc: 'x', Amt: '10', Dir: 'CR' }, 1, m, 'INR')).toMatchObject({ row: { amount: 1000 } });
    expect(normalizeRow({ Date: '2026-03-01', Desc: 'x', Amt: '10', Dir: '??' }, 1, m, 'INR').ok).toBe(false);
  });
  it('date formats are explicit; ambiguous dates follow the chosen format', () => {
    expect(parseDateWithFormat('03/04/2026', 'DD/MM/YYYY')).toBe('2026-04-03');
    expect(parseDateWithFormat('03/04/2026', 'MM/DD/YYYY')).toBe('2026-03-04');
    expect(parseDateWithFormat('29.02.2024', 'DD.MM.YYYY')).toBe('2024-02-29');
    expect(parseDateWithFormat('29-02-2025', 'DD-MM-YYYY')).toBeNull();
    expect(parseDateWithFormat('2026/01/01', 'YYYY-MM-DD')).toBeNull();
  });
  it('reports bad rows with reasons', () => {
    const m = map({ amount: 'Amt', currency: 'Cur' });
    const bad = (rec: Record<string, string>) => normalizeRow(rec, 9, m, 'INR');
    expect(bad({ Date: 'yesterday', Desc: 'x', Amt: '1', Cur: '' })).toMatchObject({ ok: false, error: expect.stringMatching(/Invalid date/) });
    expect(bad({ Date: '2026-01-01', Desc: '', Amt: '1', Cur: '' })).toMatchObject({ ok: false, error: 'Description is empty' });
    expect(bad({ Date: '2026-01-01', Desc: 'x', Amt: '0.00', Cur: '' })).toMatchObject({ ok: false, error: 'Amount is zero' });
    expect(bad({ Date: '2026-01-01', Desc: 'x', Amt: '1.234', Cur: '' })).toMatchObject({ ok: false });
    expect(bad({ Date: '2026-01-01', Desc: 'x', Amt: 'abc', Cur: '' })).toMatchObject({ ok: false });
    expect(bad({ Date: '2026-01-01', Desc: 'x', Amt: '5', Cur: 'usd' })).toMatchObject({ ok: false, error: expect.stringMatching(/does not match/) });
  });
});

describe('fingerprints, rules and mapping guesses', () => {
  it('fingerprints are stable, description-normalised and occurrence-aware', () => {
    const a = fingerprint('acc1', '2026-01-01', -500, 'Lumen  Cafe!');
    expect(a).toBe(fingerprint('acc1', '2026-01-01', -500, 'lumen cafe'));
    expect(a).not.toBe(fingerprint('acc1', '2026-01-01', -500, 'lumen cafe', 1));
    expect(a).not.toBe(fingerprint('acc2', '2026-01-01', -500, 'lumen cafe'));
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });
  it('first matching rule wins, case-insensitively', () => {
    const rules = [
      { contains: 'nimbus', categoryId: 'food' },
      { contains: 'Grocers', categoryId: 'other' },
    ];
    expect(applyRules('NIMBUS Grocers', rules)).toBe('food');
    expect(applyRules('City Grocers', rules)).toBe('other');
    expect(applyRules('Orbit Transit', rules)).toBeNull();
  });
  it('guesses common bank headers and date format', () => {
    const g = guessMapping(['Txn Date', 'Narration', 'Withdrawal Amt', 'Deposit Amt', 'Ref No'], [{ 'Txn Date': '25/03/2026' }]);
    expect(g).toMatchObject({ date: 'Txn Date', description: 'Narration', debit: 'Withdrawal Amt', credit: 'Deposit Amt', externalId: 'Ref No', dateFormat: 'DD/MM/YYYY' });
    expect(guessMapping(['Date', 'Description', 'Amount', 'Currency'])).toMatchObject({ amount: 'Amount', currency: 'Currency' });
  });
  it('sanitises file names', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('C:\\Users\\x\\stmt.csv')).toBe('stmt.csv');
    expect(safeFileName('..')).toBe('import.csv');
  });
});

describe('csvEscapeCell (formula injection)', () => {
  it('neutralises formula-leading text', () => {
    expect(csvEscapeCell('=HYPERLINK("http://evil","x")')).toBe(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(csvEscapeCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(csvEscapeCell('-2+3')).toBe("'-2+3");
    expect(csvEscapeCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(csvEscapeCell('\tTab')).toBe("'\tTab");
  });
  it('leaves plain numbers and ordinary text alone, quotes per RFC 4180', () => {
    expect(csvEscapeCell('-12.50')).toBe('-12.50');
    expect(csvEscapeCell(-5)).toBe('-5');
    expect(csvEscapeCell('Nimbus Grocers')).toBe('Nimbus Grocers');
    expect(csvEscapeCell('a,b')).toBe('"a,b"');
    expect(csvEscapeCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvEscapeCell(null)).toBe('');
    expect(toCsv(['h1', 'h2'], [['=x', 1]])).toBe("h1,h2\r\n'=x,1\r\n");
  });
});
