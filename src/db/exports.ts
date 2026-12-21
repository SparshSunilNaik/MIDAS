/**
 * Exports of ledger data to CSV and JSON. Amounts are exact decimal strings derived from
 * integer minor units. CSV text cells are protected against spreadsheet formula injection.
 */
import { todayIn } from '../core/dates.ts';
import { toCsv } from '../core/csv.ts';
import { isValidDate, LedgerError } from '../core/ledger.ts';
import { toDecimalString } from '../core/money.ts';
import type { Space } from './space.ts';
import { all, nowIso, type Param } from './sqlite.ts';

export interface ExportFilter {
  from?: string | null;
  to?: string | null;
}

function dateWhere(f: ExportFilter): { sql: string; params: Param[] } {
  const where: string[] = [];
  const params: Param[] = [];
  if (f.from) {
    if (!isValidDate(f.from)) throw new LedgerError('invalid_date', 'Invalid "from" date');
    where.push('e.date >= ?');
    params.push(f.from);
  }
  if (f.to) {
    if (!isValidDate(f.to)) throw new LedgerError('invalid_date', 'Invalid "to" date');
    where.push('e.date <= ?');
    params.push(f.to);
  }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

interface LineRow {
  entry_id: string;
  seq: number;
  date: string;
  description: string;
  payee: string | null;
  memo: string | null;
  kind: string;
  source: string;
  currency: string;
  posted_at: string;
  reverses_id: string | null;
  reversed_by_id: string | null;
  import_batch_id: string | null;
  line_no: number;
  amount_minor: number;
  line_memo: string | null;
  account_id: string;
  account_name: string;
  account_type: string;
  rstatus: string | null;
}

function journalLines(space: Space, f: ExportFilter): LineRow[] {
  const w = dateWhere(f);
  return all<LineRow>(
    space.db,
    `SELECT e.id entry_id, e.seq, e.date, e.description, e.payee, e.memo, e.kind, e.source, e.currency, e.posted_at,
            e.reverses_id, (SELECT x.id FROM journal_entries x WHERE x.reverses_id = e.id) reversed_by_id, e.import_batch_id,
            l.line_no, l.amount_minor, l.memo line_memo, a.id account_id, a.name account_name, a.type account_type, r.status rstatus
       FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id JOIN accounts a ON a.id = l.account_id
       LEFT JOIN line_reconciliation r ON r.line_id = l.id
       ${w.sql}
      ORDER BY e.date, e.seq, l.line_no`,
    ...w.params,
  );
}

export const JOURNAL_CSV_HEADERS = [
  'entry_id',
  'seq',
  'date',
  'description',
  'payee',
  'memo',
  'kind',
  'source',
  'line_no',
  'account_id',
  'account',
  'account_type',
  'debit',
  'credit',
  'currency',
  'reconciliation',
  'reverses_entry',
  'reversed_by_entry',
  'import_batch',
  'posted_at',
] as const;

/** One CSV row per journal line. Debits and credits are non-negative decimal strings. */
export function exportJournalCsv(space: Space, f: ExportFilter = {}): string {
  const rows = journalLines(space, f).map((l) => [
    l.entry_id,
    l.seq,
    l.date,
    l.description,
    l.payee,
    l.memo,
    l.kind,
    l.source,
    l.line_no,
    l.account_id,
    l.account_name,
    l.account_type,
    l.amount_minor > 0 ? toDecimalString(l.amount_minor, l.currency) : '',
    l.amount_minor < 0 ? toDecimalString(0 - l.amount_minor, l.currency) : '',
    l.currency,
    l.rstatus ?? 'uncleared',
    l.reverses_id,
    l.reversed_by_id,
    l.import_batch_id,
    l.posted_at,
  ]);
  return toCsv(JOURNAL_CSV_HEADERS, rows);
}

/** Accounts with natural-sign balances as of a date (inclusive; default: all time). */
export function exportAccountsCsv(space: Space, asOf?: string | null): string {
  if (asOf && !isValidDate(asOf)) throw new LedgerError('invalid_date', 'Invalid "as of" date');
  const balances = space.balances(asOf ?? undefined);
  const rows = space.accounts().map((a) => [
    a.id,
    a.name,
    a.type,
    a.subtype,
    a.currency,
    toDecimalString(balances.get(a.id) ?? 0, a.currency),
    a.archived ? 'yes' : 'no',
  ]);
  return toCsv(['account_id', 'name', 'type', 'subtype', 'currency', asOf ? `balance_as_of_${asOf}` : 'balance', 'archived'], rows);
}

export interface JournalJsonExport {
  format: 'midas-journal-export';
  version: 1;
  exportedAt: string;
  baseCurrency: string;
  filters: { from: string | null; to: string | null };
  notice: string;
  accounts: { id: string; name: string; type: string; subtype: string; currency: string; archived: boolean }[];
  entries: {
    id: string;
    seq: number;
    date: string;
    description: string;
    payee: string | null;
    memo: string | null;
    kind: string;
    source: string;
    currency: string;
    postedAt: string;
    reversesId: string | null;
    reversedById: string | null;
    importBatchId: string | null;
    lines: { lineNo: number; accountId: string; account: string; amountMinor: number; amount: string; side: 'debit' | 'credit'; reconciliation: string }[];
  }[];
}

export function exportJournalJson(space: Space, f: ExportFilter = {}): JournalJsonExport {
  const lines = journalLines(space, f);
  const entries: JournalJsonExport['entries'] = [];
  let current: JournalJsonExport['entries'][number] | undefined;
  for (const l of lines) {
    if (!current || current.id !== l.entry_id) {
      current = {
        id: l.entry_id,
        seq: l.seq,
        date: l.date,
        description: l.description,
        payee: l.payee,
        memo: l.memo,
        kind: l.kind,
        source: l.source,
        currency: l.currency,
        postedAt: l.posted_at,
        reversesId: l.reverses_id,
        reversedById: l.reversed_by_id,
        importBatchId: l.import_batch_id,
        lines: [],
      };
      entries.push(current);
    }
    current.lines.push({
      lineNo: l.line_no,
      accountId: l.account_id,
      account: l.account_name,
      amountMinor: l.amount_minor,
      amount: toDecimalString(l.amount_minor, l.currency),
      side: l.amount_minor > 0 ? 'debit' : 'credit',
      reconciliation: l.rstatus ?? 'uncleared',
    });
  }
  return {
    format: 'midas-journal-export',
    version: 1,
    exportedAt: nowIso(),
    baseCurrency: space.baseCurrency,
    filters: { from: f.from ?? null, to: f.to ?? null },
    notice: 'Recorded ledger entries from MIDAS. These are bookkeeping records, not bank statements or proof of settlement.',
    accounts: space.accounts().map((a) => ({ id: a.id, name: a.name, type: a.type, subtype: a.subtype, currency: a.currency, archived: a.archived })),
    entries,
  };
}

/** Suggested download file name; matches the `midas-export-*` pattern ignored by git. */
export function exportFileName(kind: string, ext: 'csv' | 'json'): string {
  const safe = kind.replace(/[^a-z0-9-]+/gi, '-').slice(0, 40) || 'data';
  return `midas-export-${safe}-${todayIn()}.${ext}`;
}
