/**
 * CSV import pipeline: parse → map → preview (with duplicate detection) → explicit confirm →
 * atomic commit through the normal ledger posting path → optional rollback via reversals.
 *
 * The client never supplies the rows to post. On commit the server re-parses the original
 * text and re-runs the preview, so the posted entries are exactly those the server validated.
 */
import { z } from 'zod';
import {
  applyRules,
  CategoryRuleSchema,
  fingerprint,
  ImportMappingSchema,
  type ImportMappingInput,
  normalizeDescription,
  normalizeRow,
  parseCsv,
  safeFileName,
  sha256Hex,
} from '../core/csv.ts';
import { newId } from '../core/ids.ts';
import { type Account, type EntryKind, type JournalDraft, LedgerError, reversalDraft, validateDraft } from '../core/ledger.ts';
import type { Actor, Space } from './space.ts';
import { all, get, nowIso, run, tx } from './sqlite.ts';

export const PreviewInputSchema = z.object({
  fileName: z.string().max(500).default('import.csv'),
  text: z.string(),
  accountId: z.string().min(1).max(100),
  mapping: ImportMappingSchema,
  defaultIncomeCategoryId: z.string().max(100).nullish(),
  defaultExpenseCategoryId: z.string().max(100).nullish(),
  rules: z.array(CategoryRuleSchema).max(200).default([]),
});

export type PreviewInput = z.input<typeof PreviewInputSchema>;

export type DuplicateReason = 'external_id' | 'fingerprint' | 'ledger_match' | 'file_external_id';

export interface PreviewRow {
  rowNo: number;
  status: 'ready' | 'duplicate' | 'error';
  date: string | null;
  description: string | null;
  amount: number | null;
  currency: string | null;
  kind: EntryKind | null;
  categoryId: string | null;
  categoryName: string | null;
  externalId: string | null;
  fingerprint: string | null;
  duplicateReason: DuplicateReason | null;
  duplicateOf: string | null;
  message: string | null;
  /** Generation suffix for the idempotency key (number of rolled-back imports of this row). */
  generation: number;
  raw: Record<string, string>;
}

export interface ImportPreview {
  fileName: string;
  fileSha256: string;
  accountId: string;
  accountName: string;
  currency: string;
  headers: string[];
  rows: PreviewRow[];
  summary: { total: number; ready: number; duplicate: number; error: number; inflow: number; outflow: number };
  previouslyImported: { batchId: string; createdAt: string; status: string }[];
}

interface Resolved {
  input: z.output<typeof PreviewInputSchema>;
  account: Account;
}

function resolveInput(space: Space, raw: PreviewInput): Resolved {
  const parsed = PreviewInputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new LedgerError('invalid_import', parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
  }
  const input = parsed.data;
  const account = space.account(input.accountId);
  if (!account) throw new LedgerError('not_found', 'Import account not found');
  if (account.type !== 'asset' && account.type !== 'liability') {
    throw new LedgerError('invalid_account', 'Statements can only be imported into asset or liability accounts');
  }
  if (account.archived) throw new LedgerError('archived_account', 'Import account is archived');
  return { input, account };
}

function draftFor(account: Account, counter: Account, date: string, description: string, amount: number): JournalDraft {
  const kind: EntryKind = counter.type === 'income' ? 'income' : counter.type === 'expense' ? 'expense' : 'transfer';
  return {
    date,
    description,
    kind,
    currency: account.currency,
    lines: [
      { accountId: account.id, amount },
      { accountId: counter.id, amount: 0 - amount },
    ],
  };
}

/** Build the preview. Pure read: nothing is written. */
export function previewImport(space: Space, raw: PreviewInput): ImportPreview {
  const { input, account } = resolveInput(space, raw);
  const mapping = input.mapping;
  const csv = parseCsv(input.text);
  for (const col of [mapping.date, mapping.description, mapping.amount, mapping.debit, mapping.credit, mapping.direction?.column, mapping.currency, mapping.category, mapping.externalId]) {
    if (col && !csv.headers.includes(col)) throw new LedgerError('unknown_column', `Column "${col}" is not in the file`);
  }
  const accounts = space.accountMap();
  const byName = new Map<string, Account>();
  for (const a of accounts.values()) if (!a.archived && (a.type === 'income' || a.type === 'expense')) byName.set(`${a.type}:${a.name.toLowerCase()}`, a);

  const fileSha256 = sha256Hex(input.text);
  const previouslyImported = all<{ id: string; created_at: string; status: string }>(
    space.db,
    'SELECT id, created_at, status FROM import_batches WHERE file_sha256 = ? AND account_id = ? ORDER BY created_at',
    fileSha256,
    account.id,
  ).map((b) => ({ batchId: b.id, createdAt: b.created_at, status: b.status }));

  const priorImport = space.db.prepare(
    `SELECT r.entry_id, b.status bstatus FROM import_rows r JOIN import_batches b ON b.id = r.batch_id
      WHERE r.account_id = ? AND r.status = 'posted' AND (r.external_id = ? OR r.fingerprint = ?)`,
  );
  const ledgerMatches = space.db.prepare(
    `SELECT e.id, e.description FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
      WHERE l.account_id = ? AND e.date = ? AND l.amount_minor = ? AND e.reverses_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM journal_entries x WHERE x.reverses_id = e.id)
      ORDER BY e.seq`,
  );

  const rows: PreviewRow[] = [];
  const occurrences = new Map<string, number>();
  const ledgerUsed = new Map<string, number>();
  const extSeen = new Set<string>();
  const summary = { total: 0, ready: 0, duplicate: 0, error: 0, inflow: 0, outflow: 0 };

  csv.rows.forEach((record, i) => {
    const rowNo = i + 1;
    const rawPreview: Record<string, string> = {};
    for (const h of csv.headers) rawPreview[h] = String(record[h] ?? '').slice(0, 200);
    const row: PreviewRow = {
      rowNo,
      status: 'error',
      date: null,
      description: null,
      amount: null,
      currency: null,
      kind: null,
      categoryId: null,
      categoryName: null,
      externalId: null,
      fingerprint: null,
      duplicateReason: null,
      duplicateOf: null,
      message: null,
      generation: 0,
      raw: rawPreview,
    };
    rows.push(row);
    summary.total++;
    const structural = csv.rowErrors.get(rowNo);
    if (structural) {
      row.message = structural;
      summary.error++;
      return;
    }
    const n = normalizeRow(record, rowNo, mapping, account.currency);
    if (!n.ok) {
      row.message = n.error;
      summary.error++;
      return;
    }
    const r = n.row;
    Object.assign(row, { date: r.date, description: r.description, amount: r.amount, currency: r.currency, externalId: r.externalId });

    // ---- category / counter-account resolution
    let counterId: string | null = applyRules(r.description, input.rules);
    if (!counterId && r.categoryHint) {
      const hintType = r.amount > 0 ? 'income' : 'expense';
      counterId = byName.get(`${hintType}:${r.categoryHint.toLowerCase()}`)?.id ?? null;
    }
    if (!counterId) counterId = (r.amount > 0 ? input.defaultIncomeCategoryId : input.defaultExpenseCategoryId) ?? null;
    const counter = counterId ? accounts.get(counterId) : undefined;
    if (!counter) {
      row.message = 'No category: add a rule or choose a default category';
      summary.error++;
      return;
    }
    if (counter.id === account.id || counter.type === 'equity') {
      row.message = `"${counter.name}" cannot be the counter-account for this import`;
      summary.error++;
      return;
    }
    const draft = draftFor(account, counter, r.date, r.description, r.amount);
    try {
      validateDraft(draft, accounts);
    } catch (e) {
      row.message = (e as Error).message;
      summary.error++;
      return;
    }
    row.kind = draft.kind;
    row.categoryId = counter.id;
    row.categoryName = counter.name;

    // ---- fingerprint (occurrence-aware so identical rows in one file stay distinct)
    const tupleKey = `${r.date}|${r.amount}|${normalizeDescription(r.description)}`;
    const occ = occurrences.get(tupleKey) ?? 0;
    occurrences.set(tupleKey, occ + 1);
    row.fingerprint = fingerprint(account.id, r.date, r.amount, r.description, occ);

    // ---- duplicate detection
    const markDup = (reason: DuplicateReason, of: string | null, msg: string) => {
      row.status = 'duplicate';
      row.duplicateReason = reason;
      row.duplicateOf = of;
      row.message = msg;
      summary.duplicate++;
    };
    if (r.externalId) {
      if (extSeen.has(r.externalId)) {
        markDup('file_external_id', null, `Reference ${r.externalId} appears more than once in this file`);
        return;
      }
      extSeen.add(r.externalId);
    }
    const prior = priorImport.all(account.id, r.externalId ?? '\u0000none', row.fingerprint) as { entry_id: string | null; bstatus: string }[];
    const live = prior.find((p) => p.bstatus === 'committed');
    if (live) {
      markDup(r.externalId ? 'external_id' : 'fingerprint', live.entry_id, 'Already imported in an earlier batch');
      return;
    }
    row.generation = prior.filter((p) => p.bstatus === 'rolled_back').length;
    // existing ledger entries (any source) with the same account, date and signed amount
    const candidates = (ledgerMatches.all(account.id, r.date, r.amount) as { id: string; description: string }[]).filter((c) => {
      const a = normalizeDescription(c.description);
      const b = normalizeDescription(r.description);
      return a === b || (a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b));
    });
    const used = ledgerUsed.get(tupleKey) ?? 0;
    if (candidates.length > used) {
      ledgerUsed.set(tupleKey, used + 1);
      markDup('ledger_match', candidates[used]!.id, 'A matching entry already exists in the ledger');
      return;
    }
    row.status = 'ready';
    summary.ready++;
    if (r.amount > 0) summary.inflow += r.amount;
    else summary.outflow += 0 - r.amount;
  });

  return {
    fileName: safeFileName(input.fileName),
    fileSha256,
    accountId: account.id,
    accountName: account.name,
    currency: account.currency,
    headers: csv.headers,
    rows,
    summary,
    previouslyImported,
  };
}

export interface CommitOptions {
  confirm: boolean;
  /** Skip rows that merely resemble existing ledger entries (default true). Already-imported rows are always skipped. */
  skipDuplicates?: boolean;
  idempotencyKey?: string | null;
  actor?: Actor;
}

export interface CommitResult {
  batchId: string;
  posted: number;
  duplicates: number;
  errors: number;
  skipped: number;
  entryIds: string[];
  eventId: string;
  replayed: boolean;
}

export function commitImport(space: Space, raw: PreviewInput, opts: CommitOptions): CommitResult {
  if (opts.confirm !== true) throw new LedgerError('confirmation_required', 'Import must be explicitly confirmed');
  const skipDuplicates = opts.skipDuplicates ?? true;
  const actor = opts.actor ?? 'import';
  const { input } = resolveInput(space, raw);
  const requestFingerprint = {
    fileSha256: sha256Hex(input.text),
    accountId: input.accountId,
    mapping: input.mapping,
    rules: input.rules,
    defaultIncomeCategoryId: input.defaultIncomeCategoryId ?? null,
    defaultExpenseCategoryId: input.defaultExpenseCategoryId ?? null,
    skipDuplicates,
  };
  const out = tx(space.db, () =>
    space.idempotent('import.commit', opts.idempotencyKey, requestFingerprint, () => {
      // Re-run the preview inside the write transaction: authoritative and race-free.
      const preview = previewImport(space, raw);
      const accounts = space.accountMap();
      const account = accounts.get(preview.accountId)!;
      const batchId = newId('imp');
      const now = nowIso();
      run(
        space.db,
        `INSERT INTO import_batches (id, created_at, file_name, file_sha256, account_id, mapping, row_count, posted_count,
           duplicate_count, error_count, status) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'committed')`,
        batchId,
        now,
        preview.fileName,
        preview.fileSha256,
        account.id,
        JSON.stringify({
          mapping: input.mapping,
          rules: input.rules,
          defaultIncomeCategoryId: input.defaultIncomeCategoryId ?? null,
          defaultExpenseCategoryId: input.defaultExpenseCategoryId ?? null,
          skipDuplicates,
        }),
        preview.rows.length,
      );
      const insRow = space.db.prepare(
        `INSERT INTO import_rows (batch_id, row_no, account_id, fingerprint, external_id, status, entry_id, message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      let posted = 0;
      let duplicates = 0;
      let errors = 0;
      let skipped = 0;
      let inflow = 0;
      let outflow = 0;
      const entryIds: string[] = [];
      for (const row of preview.rows) {
        const postable = row.status === 'ready' || (row.status === 'duplicate' && row.duplicateReason === 'ledger_match' && !skipDuplicates);
        if (!postable) {
          if (row.status === 'duplicate') duplicates++;
          else errors++;
          insRow.run(batchId, row.rowNo, account.id, row.fingerprint ?? '', row.externalId, row.status, row.duplicateOf, row.message);
          continue;
        }
        const counter = accounts.get(row.categoryId!)!;
        const draft = draftFor(account, counter, row.date!, row.description!, row.amount!);
        const base = row.externalId ? `import:${account.id}:ext:${row.externalId}` : `import:${account.id}:fp:${row.fingerprint}`;
        const key = row.generation > 0 ? `${base}:g${row.generation}` : base;
        const res = space.post(draft, {
          source: 'import',
          actor,
          idempotencyKey: key,
          importBatchId: batchId,
          importRowNo: row.rowNo,
          quiet: true,
          silentEvent: true,
        });
        if (res.replayed) {
          // Safety net: the idempotency layer already holds this row — never double-post.
          skipped++;
          insRow.run(batchId, row.rowNo, account.id, row.fingerprint ?? '', row.externalId, 'skipped', res.entry.id, 'Already posted (idempotency key)');
          continue;
        }
        posted++;
        entryIds.push(res.entry.id);
        if (row.amount! > 0) inflow += row.amount!;
        else outflow += 0 - row.amount!;
        insRow.run(batchId, row.rowNo, account.id, row.fingerprint ?? '', row.externalId, 'posted', res.entry.id, null);
      }
      // import_batches has no immutability trigger; counts are finalised within the same transaction
      run(
        space.db,
        'UPDATE import_batches SET posted_count = ?, duplicate_count = ?, error_count = ? WHERE id = ?',
        posted,
        duplicates,
        errors + skipped,
        batchId,
      );
      const event = space.emit('import.committed', null, {
        batchId,
        count: posted,
        currency: account.currency,
        amount: inflow + outflow,
        description: `Imported ${posted} ${posted === 1 ? 'entry' : 'entries'} from ${preview.fileName} into ${account.name}`,
      });
      space.audit(actor, 'import.committed', 'import_batch', batchId, {
        fileName: preview.fileName,
        fileSha256: preview.fileSha256,
        accountId: account.id,
        rows: preview.rows.length,
        posted,
        duplicates,
        errors,
        skipped,
        inflow,
        outflow,
        eventId: event.id,
      });
      return { batchId, posted, duplicates, errors, skipped, entryIds, eventId: event.id };
    }),
  );
  return { ...out.result, replayed: out.replayed };
}

/**
 * Undo an import by posting a reversal for each of its entries (dated like the original so
 * period reports exclude the rolled-back import). Nothing is deleted; history stays auditable.
 */
export function rollbackImport(space: Space, batchId: string, opts: { actor?: Actor; reason?: string } = {}) {
  const actor = opts.actor ?? 'user';
  return tx(space.db, () => {
    const batch = get<{ id: string; status: string; file_name: string; account_id: string }>(
      space.db,
      'SELECT id, status, file_name, account_id FROM import_batches WHERE id = ?',
      batchId,
    );
    if (!batch) throw new LedgerError('not_found', 'Import batch not found');
    if (batch.status !== 'committed') throw new LedgerError('already_rolled_back', 'This import was already rolled back');
    const ids = all<{ id: string }>(
      space.db,
      `SELECT e.id FROM journal_entries e WHERE e.import_batch_id = ? AND e.reverses_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM journal_entries x WHERE x.reverses_id = e.id) ORDER BY e.seq`,
      batchId,
    ).map((r) => r.id);
    const reversalIds: string[] = [];
    for (const id of ids) {
      const original = space.entry(id)!;
      const draft = reversalDraft(original, original.date, opts.reason ?? `Rollback of import ${batch.file_name}`);
      const res = space.post(draft, { source: 'import', actor, importBatchId: batchId, quiet: true, silentEvent: true });
      reversalIds.push(res.entry.id);
    }
    run(space.db, "UPDATE import_batches SET status = 'rolled_back', rolled_back_at = ? WHERE id = ?", nowIso(), batchId);
    const event = space.emit('import.rolled_back', null, {
      batchId,
      count: reversalIds.length,
      description: `Rolled back ${reversalIds.length} imported ${reversalIds.length === 1 ? 'entry' : 'entries'} from ${batch.file_name}`,
    });
    space.audit(actor, 'import.rolled_back', 'import_batch', batchId, { reversed: reversalIds.length, reversalIds, eventId: event.id });
    return { batchId, reversed: reversalIds.length, reversalIds, eventId: event.id };
  });
}

export interface ImportBatchSummary {
  id: string;
  createdAt: string;
  fileName: string;
  fileSha256: string;
  accountId: string;
  accountName: string;
  rowCount: number;
  postedCount: number;
  duplicateCount: number;
  errorCount: number;
  status: 'committed' | 'rolled_back';
  rolledBackAt: string | null;
}

export function listImports(space: Space): ImportBatchSummary[] {
  return all<{
    id: string;
    created_at: string;
    file_name: string;
    file_sha256: string;
    account_id: string;
    account_name: string;
    row_count: number;
    posted_count: number;
    duplicate_count: number;
    error_count: number;
    status: 'committed' | 'rolled_back';
    rolled_back_at: string | null;
  }>(
    space.db,
    `SELECT b.*, a.name account_name FROM import_batches b JOIN accounts a ON a.id = b.account_id ORDER BY b.created_at DESC, b.rowid DESC`,
  ).map((b) => ({
    id: b.id,
    createdAt: b.created_at,
    fileName: b.file_name,
    fileSha256: b.file_sha256,
    accountId: b.account_id,
    accountName: b.account_name,
    rowCount: b.row_count,
    postedCount: b.posted_count,
    duplicateCount: b.duplicate_count,
    errorCount: b.error_count,
    status: b.status,
    rolledBackAt: b.rolled_back_at,
  }));
}

export function importRows(space: Space, batchId: string) {
  return all<{ row_no: number; status: string; entry_id: string | null; external_id: string | null; message: string | null }>(
    space.db,
    'SELECT row_no, status, entry_id, external_id, message FROM import_rows WHERE batch_id = ? ORDER BY row_no',
    batchId,
  ).map((r) => ({ rowNo: r.row_no, status: r.status, entryId: r.entry_id, externalId: r.external_id, message: r.message }));
}

export type { ImportMappingInput };
