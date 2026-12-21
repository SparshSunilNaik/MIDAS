/**
 * Safe CSV handling for MIDAS imports and exports. Pure: no database access.
 *
 * Import safety:
 *  - hard limits on file size, row count, column count and cell length
 *  - binary / NUL content is rejected
 *  - content is treated as inert text: no type coercion, no formula evaluation, no macros
 *
 * Export safety:
 *  - csvEscapeCell() neutralises spreadsheet formula injection and quotes per RFC 4180
 */
import { createHash } from 'node:crypto';
import Papa from 'papaparse';
import { z } from 'zod';
import { isValidDate, LedgerError } from './ledger.ts';
import { MoneyError, parseAmount } from './money.ts';

export const CSV_LIMITS = Object.freeze({
  maxBytes: 2 * 1024 * 1024,
  maxRows: 20_000,
  maxColumns: 60,
  maxCellChars: 2_000,
});

export const DATE_FORMATS = ['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD-MM-YYYY', 'DD.MM.YYYY'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

const column = z.string().trim().min(1).max(200);

/**
 * Column mapping for a CSV file. Exactly one amount strategy must be configured:
 *  - signed:    `amount` only (sign interpreted via `amountSign`)
 *  - split:     `debit` (money out) and `credit` (money in) columns, bank-statement convention
 *  - direction: `amount` (absolute) plus `direction` column whose values say in/out
 */
export const ImportMappingSchema = z
  .object({
    date: column,
    description: column,
    amount: column.optional(),
    debit: column.optional(),
    credit: column.optional(),
    direction: z
      .object({
        column,
        debitValues: z.array(z.string().trim().min(1).max(50)).min(1).max(20),
        creditValues: z.array(z.string().trim().min(1).max(50)).min(1).max(20),
      })
      .optional(),
    currency: column.optional(),
    category: column.optional(),
    externalId: column.optional(),
    dateFormat: z.enum(DATE_FORMATS).default('YYYY-MM-DD'),
    amountSign: z.enum(['positive_is_inflow', 'positive_is_outflow']).default('positive_is_inflow'),
    decimalSeparator: z.enum(['.', ',']).default('.'),
  })
  .superRefine((m, ctx) => {
    const signed = !!m.amount && !m.direction && !m.debit && !m.credit;
    const split = !!m.debit && !!m.credit && !m.amount && !m.direction;
    const direction = !!m.amount && !!m.direction && !m.debit && !m.credit;
    if ([signed, split, direction].filter(Boolean).length !== 1) {
      ctx.addIssue({
        code: 'custom',
        message:
          'Configure exactly one amount strategy: "amount" alone, "debit" + "credit", or "amount" + "direction"',
      });
    }
  });

export type ImportMapping = z.output<typeof ImportMappingSchema>;
export type ImportMappingInput = z.input<typeof ImportMappingSchema>;

export function amountStrategy(m: ImportMapping): 'signed' | 'split' | 'direction' {
  if (m.debit && m.credit) return 'split';
  if (m.direction) return 'direction';
  return 'signed';
}

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
  /** Data rows that could not be read structurally (1-based data row number → message). */
  rowErrors: Map<number, string>;
}

function fail(code: string, message: string): never {
  throw new LedgerError(code, message);
}

/** Parse CSV text with a header row, enforcing all safety limits. */
export function parseCsv(text: string): ParsedCsv {
  if (typeof text !== 'string') fail('invalid_file', 'CSV content must be text');
  if (Buffer.byteLength(text, 'utf8') > CSV_LIMITS.maxBytes) {
    fail('file_too_large', `CSV files are limited to ${CSV_LIMITS.maxBytes / 1024 / 1024} MB`);
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.includes('\u0000')) fail('binary_content', 'File appears to be binary, not CSV text');
  // a high proportion of non-whitespace control characters also indicates binary content
  const sample = text.slice(0, 8192);
  let ctrl = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) ctrl++;
  }
  if (sample.length > 0 && ctrl / sample.length > 0.01) fail('binary_content', 'File appears to be binary, not CSV text');
  if (text.trim() === '') fail('empty_file', 'CSV file is empty');

  const parsed = Papa.parse<string[]>(text, { header: false, skipEmptyLines: 'greedy', dynamicTyping: false });
  const data = parsed.data;
  if (data.length === 0) fail('empty_file', 'CSV file is empty');
  if (data.length - 1 > CSV_LIMITS.maxRows) fail('too_many_rows', `CSV files are limited to ${CSV_LIMITS.maxRows} rows`);
  const rawHeaders = data[0]!;
  if (rawHeaders.length > CSV_LIMITS.maxColumns) {
    fail('too_many_columns', `CSV files are limited to ${CSV_LIMITS.maxColumns} columns`);
  }
  const headers: string[] = [];
  const seen = new Set<string>();
  rawHeaders.forEach((h, i) => {
    const name = cleanText(String(h ?? '')).slice(0, 200) || `Column ${i + 1}`;
    if (seen.has(name.toLowerCase())) fail('duplicate_header', `Duplicate column header "${name}"`);
    seen.add(name.toLowerCase());
    headers.push(name);
  });
  const rows: Record<string, string>[] = [];
  const rowErrors = new Map<number, string>();
  for (let r = 1; r < data.length; r++) {
    const cells = data[r]!;
    const rowNo = r;
    for (const cell of cells) {
      if (String(cell).length > CSV_LIMITS.maxCellChars) {
        fail('cell_too_large', `Row ${rowNo} has a cell longer than ${CSV_LIMITS.maxCellChars} characters`);
      }
    }
    // tolerate trailing empty cells, reject genuinely misaligned rows
    let trimmed = cells;
    while (trimmed.length > headers.length && String(trimmed[trimmed.length - 1] ?? '').trim() === '') {
      trimmed = trimmed.slice(0, -1);
    }
    const record: Record<string, string> = Object.create(null);
    headers.forEach((h, i) => {
      record[h] = String(trimmed[i] ?? '');
    });
    rows.push(record);
    if (trimmed.length !== headers.length) {
      rowErrors.set(rowNo, `Expected ${headers.length} columns but found ${trimmed.length}`);
    }
  }
  return { headers, rows, rowErrors };
}

/** Remove control characters and collapse whitespace. */
export function cleanText(s: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional sanitisation of control characters
  return s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function normalizeDescription(s: string): string {
  return cleanText(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function parseDateWithFormat(value: string, format: DateFormat): string | null {
  const v = value.trim();
  let y: string | undefined;
  let m: string | undefined;
  let d: string | undefined;
  let match: RegExpExecArray | null;
  switch (format) {
    case 'YYYY-MM-DD':
      match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
      if (match) [, y, m, d] = match;
      break;
    case 'DD/MM/YYYY':
      match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
      if (match) [, d, m, y] = match;
      break;
    case 'MM/DD/YYYY':
      match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
      if (match) [, m, d, y] = match;
      break;
    case 'DD-MM-YYYY':
      match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(v);
      if (match) [, d, m, y] = match;
      break;
    case 'DD.MM.YYYY':
      match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v);
      if (match) [, d, m, y] = match;
      break;
  }
  if (!y || !m || !d) return null;
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isValidDate(iso) ? iso : null;
}

/**
 * Parse a statement amount into minor units. Accepts currency symbols, Indian/western grouping,
 * parentheses for negatives, trailing minus, and a configurable decimal separator.
 * Never rounds: excess precision is an error.
 */
export function parseStatementAmount(value: string, currency: string, decimalSeparator: '.' | ',' = '.'): number {
  let v = cleanText(value);
  if (v === '') throw new MoneyError('Amount is empty');
  let negative = false;
  if (/^\(.*\)$/.test(v)) {
    negative = true;
    v = v.slice(1, -1);
  }
  if (/-\s*$/.test(v) && !/^-/.test(v)) {
    negative = !negative;
    v = v.replace(/-\s*$/, '');
  }
  // keep only digits, separators and sign
  v = v.replace(/[^\d.,+\- ]/g, '').trim();
  if (decimalSeparator === ',') v = v.replace(/[.\s]/g, '').replace(',', '.');
  if (/^-/.test(v)) {
    negative = !negative;
    v = v.slice(1);
  } else if (/^\+/.test(v)) v = v.slice(1);
  if (!/^[\d., ]+$/.test(v) || !/\d/.test(v)) throw new MoneyError(`Not a valid amount: "${value}"`);
  const minor = parseAmount(v, currency);
  return negative ? 0 - minor : minor;
}

export interface NormalizedRow {
  rowNo: number;
  date: string;
  description: string;
  /** Signed minor units from the account's perspective: + money in, − money out. */
  amount: number;
  currency: string;
  categoryHint: string | null;
  externalId: string | null;
}

export type NormalizeResult = { ok: true; row: NormalizedRow } | { ok: false; rowNo: number; error: string };

function cell(record: Record<string, string>, col: string | undefined): string {
  if (!col) return '';
  return Object.hasOwn(record, col) ? String(record[col] ?? '') : '';
}

export function normalizeRow(record: Record<string, string>, rowNo: number, mapping: ImportMapping, accountCurrency: string): NormalizeResult {
  const err = (error: string): NormalizeResult => ({ ok: false, rowNo, error });
  const rawDate = cell(record, mapping.date);
  const date = parseDateWithFormat(rawDate, mapping.dateFormat);
  if (!date) return err(`Invalid date "${cleanText(rawDate).slice(0, 40)}" (expected ${mapping.dateFormat})`);
  const description = cleanText(cell(record, mapping.description)).slice(0, 200);
  if (!description) return err('Description is empty');

  let currency = accountCurrency;
  if (mapping.currency) {
    const c = cleanText(cell(record, mapping.currency)).toUpperCase();
    if (c) currency = c;
  }
  if (currency !== accountCurrency) {
    return err(`Row currency ${currency.slice(0, 10)} does not match the account currency ${accountCurrency}; no exchange rate is applied`);
  }

  let amount: number;
  try {
    const strategy = amountStrategy(mapping);
    if (strategy === 'split') {
      const out = cleanText(cell(record, mapping.debit));
      const inn = cleanText(cell(record, mapping.credit));
      if (!out && !inn) return err('Both debit and credit are empty');
      const o = out ? parseStatementAmount(out, currency, mapping.decimalSeparator) : 0;
      const i = inn ? parseStatementAmount(inn, currency, mapping.decimalSeparator) : 0;
      if (o < 0 || i < 0) return err('Debit and credit columns must not be negative');
      amount = i - o;
    } else if (strategy === 'direction') {
      const abs = parseStatementAmount(cell(record, mapping.amount), currency, mapping.decimalSeparator);
      const dir = cleanText(cell(record, mapping.direction!.column)).toLowerCase();
      const isOut = mapping.direction!.debitValues.some((v) => v.toLowerCase() === dir);
      const isIn = mapping.direction!.creditValues.some((v) => v.toLowerCase() === dir);
      if (isOut === isIn) return err(`Unrecognised direction "${dir.slice(0, 30)}"`);
      amount = isOut ? -Math.abs(abs) : Math.abs(abs);
    } else {
      const v = parseStatementAmount(cell(record, mapping.amount), currency, mapping.decimalSeparator);
      amount = mapping.amountSign === 'positive_is_inflow' ? v : 0 - v;
    }
  } catch (e) {
    return err((e as Error).message);
  }
  if (amount === 0) return err('Amount is zero');
  if (!Number.isSafeInteger(amount)) return err('Amount out of range');

  const categoryHint = mapping.category ? cleanText(cell(record, mapping.category)).slice(0, 80) || null : null;
  const externalId = mapping.externalId ? cleanText(cell(record, mapping.externalId)).slice(0, 120) || null : null;
  return { ok: true, row: { rowNo, date, description, amount, currency, categoryHint, externalId } };
}

/**
 * Stable fingerprint of a statement line. `occurrence` distinguishes genuinely identical rows
 * within one file (two identical coffees on the same day) so they are not collapsed.
 */
export function fingerprint(accountId: string, date: string, amount: number, description: string, occurrence = 0): string {
  return createHash('sha256')
    .update(`${accountId}|${date}|${amount}|${normalizeDescription(description)}|${occurrence}`)
    .digest('hex');
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

const HEADER_HINTS: Record<string, RegExp[]> = {
  date: [/^(txn |transaction |posting |posted |value )?date$/i, /date/i],
  description: [/^(description|narration|details|particulars|memo|payee|merchant|remarks)$/i, /desc|narration|particular|detail|payee|merchant/i],
  debit: [/^(debit|withdrawal|withdrawals|money out|paid out|dr|debit amount)$/i, /debit|withdraw/i],
  credit: [/^(credit|deposit|deposits|money in|paid in|cr|credit amount)$/i, /credit|deposit/i],
  amount: [/^(amount|amt|value|transaction amount)$/i, /amount/i],
  currency: [/^(currency|ccy|cur)$/i],
  category: [/^(category|type|tag)$/i],
  externalId: [/^(id|reference|ref|ref no|reference no|transaction id|txn id|cheque no)$/i, /\b(ref|reference|txn id|transaction id)\b/i],
};

/** Best-effort mapping suggestion from header names (and optional sample rows for date format). */
export function guessMapping(headers: string[], sample: Record<string, string>[] = []): Partial<ImportMappingInput> {
  const used = new Set<string>();
  const find = (key: string): string | undefined => {
    for (const re of HEADER_HINTS[key] ?? []) {
      const h = headers.find((x) => !used.has(x) && re.test(x));
      if (h) {
        used.add(h);
        return h;
      }
    }
    return undefined;
  };
  const date = find('date');
  const description = find('description');
  const debit = find('debit');
  const credit = find('credit');
  const amount = debit && credit ? undefined : find('amount');
  const out: Partial<ImportMappingInput> = { date, description, currency: find('currency'), category: find('category'), externalId: find('externalId') };
  if (debit && credit) Object.assign(out, { debit, credit });
  else if (amount) out.amount = amount;
  if (date && sample.length) {
    const values = sample.map((r) => String(r[date] ?? '').trim()).filter(Boolean).slice(0, 50);
    const fits = DATE_FORMATS.filter((f) => values.length > 0 && values.every((v) => parseDateWithFormat(v, f)));
    if (fits.length) out.dateFormat = fits[0];
  }
  return out;
}

export const CategoryRuleSchema = z.object({
  contains: z.string().trim().min(1).max(100),
  categoryId: z.string().min(1).max(100),
});
export type CategoryRule = z.infer<typeof CategoryRuleSchema>;

/** First rule whose text appears (case-insensitively) in the description wins. */
export function applyRules(description: string, rules: readonly CategoryRule[]): string | null {
  const d = description.toLowerCase();
  for (const r of rules) if (d.includes(r.contains.trim().toLowerCase())) return r.categoryId;
  return null;
}

// ----------------------------------------------------------------------------------- export

const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;

/**
 * Escape one CSV cell. Text that a spreadsheet could interpret as a formula (leading = + - @
 * TAB or CR) is prefixed with a single quote; plain decimal numbers are left untouched.
 */
export function csvEscapeCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'number' ? String(value) : String(value);
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s) || /^\s|\s$/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  const lines = [headers.map(csvEscapeCell).join(',')];
  for (const r of rows) lines.push(r.map(csvEscapeCell).join(','));
  return lines.join('\r\n') + '\r\n';
}

/** Strip any path components and control characters from an uploaded file name. */
export function safeFileName(name: string): string {
  const base = String(name ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = cleanText(base).replace(/^\.+/, '').slice(0, 120);
  return cleaned || 'import.csv';
}
