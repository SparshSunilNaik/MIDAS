/**
 * Portable backup and validated restore of a MIDAS space.
 *
 * - A backup is a JSON document containing every table of the space (except the transient
 *   idempotency table) plus a SHA-256 checksum over the canonical JSON of the tables.
 * - Restore ALWAYS writes into a new, non-existent database file. It never overwrites an
 *   existing space. The backup is fully validated (structure, whitelisted tables/columns,
 *   checksum, double-entry invariants) before a single row is written, and the restored
 *   ledger is re-verified afterwards. Any failure deletes the partial file.
 * - Table and column names are taken from MIDAS's own schema, never from the backup.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { closeSync, existsSync, openSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { todayIn } from '../core/dates.ts';
import { ACCOUNT_TYPES, LedgerError } from '../core/ledger.ts';
import { isSupportedCurrency } from '../core/money.ts';
import { openSpace } from './index.ts';
import { migrate, SCHEMA_VERSION } from './schema.ts';
import { type Space, stableStringify } from './space.ts';
import { all, nowIso, tx } from './sqlite.ts';

export const BACKUP_LIMITS = Object.freeze({
  maxBytes: 50 * 1024 * 1024,
  maxLines: 500_000,
  maxRowsPerTable: 1_000_000,
});

/** Insert order respects foreign keys (FK checks are also deferred to commit). */
const TABLE_ORDER = [
  'meta',
  'accounts',
  'journal_entries',
  'journal_lines',
  'line_reconciliation',
  'audit_log',
  'domain_events',
  'budgets',
  'goals',
  'goal_movements',
  'recurring',
  'recurring_runs',
  'import_batches',
  'import_rows',
  'scenarios',
  'holdings',
  'holding_trades',
  'holding_prices',
  'ai_reports',
  'ai_proposals',
];
const EXCLUDED = new Set(['idempotency', 'sqlite_sequence']);

let schemaCache: Map<string, string[]> | null = null;

/** Table → column whitelist, derived from a freshly migrated in-memory database. */
export function schemaColumns(): Map<string, string[]> {
  if (schemaCache) return schemaCache;
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
      .map((t) => t.name)
      .filter((n) => !EXCLUDED.has(n) && !n.startsWith('sqlite_'));
    const map = new Map<string, string[]>();
    const ordered = [...TABLE_ORDER.filter((t) => tables.includes(t)), ...tables.filter((t) => !TABLE_ORDER.includes(t))];
    for (const t of ordered) {
      const cols = (db.prepare(`PRAGMA table_info("${t}")`).all() as { name: string }[]).map((c) => c.name);
      map.set(t, cols);
    }
    schemaCache = map;
    return map;
  } finally {
    db.close();
  }
}

type Cell = string | number | null;
type TableRows = Record<string, Cell>[];

export interface MidasBackup {
  format: 'midas-backup';
  version: 1;
  schemaVersion: number;
  createdAt: string;
  baseCurrency: string;
  notice: string;
  tables: Record<string, TableRows>;
  checksum: string;
}

export function computeChecksum(tables: Record<string, TableRows>): string {
  return createHash('sha256').update(stableStringify(tables)).digest('hex');
}

/** Snapshot every table of the space into a portable backup object. */
export function createBackup(space: Space): MidasBackup {
  const schema = schemaColumns();
  const tables: Record<string, TableRows> = {};
  // a read transaction gives a consistent snapshot across tables
  space.db.exec('BEGIN');
  try {
    for (const [table, cols] of schema) {
      const colList = cols.map((c) => `"${c}"`).join(', ');
      tables[table] = all<Record<string, Cell>>(space.db, `SELECT ${colList} FROM "${table}" ORDER BY rowid`).map((r) => {
        const o: Record<string, Cell> = {};
        for (const c of cols) o[c] = (r[c] ?? null) as Cell;
        return o;
      });
    }
    space.db.exec('COMMIT');
  } catch (e) {
    space.db.exec('ROLLBACK');
    throw e;
  }
  return {
    format: 'midas-backup',
    version: 1,
    schemaVersion: SCHEMA_VERSION,
    createdAt: nowIso(),
    baseCurrency: space.baseCurrency,
    notice: 'MIDAS backup. Contains private financial records — store it securely and never commit it to a repository.',
    tables,
    checksum: computeChecksum(tables),
  };
}

export function serializeBackup(b: MidasBackup): string {
  return JSON.stringify(b);
}

export function backupFileName(): string {
  return `midas-backup-${todayIn()}.json`;
}

const CellSchema = z.union([z.string().max(1_000_000), z.number().refine(Number.isFinite, 'non-finite number'), z.null()]);

const BackupSchema = z
  .object({
    format: z.literal('midas-backup'),
    version: z.literal(1),
    schemaVersion: z.number().int().min(1),
    createdAt: z.string().max(64),
    baseCurrency: z.string().max(8),
    notice: z.string().max(1000).optional(),
    tables: z.record(z.string().max(64), z.array(z.record(z.string().max(64), CellSchema))),
    checksum: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export interface BackupValidation {
  backup: MidasBackup;
  stats: { accounts: number; entries: number; lines: number; tables: Record<string, number> };
  /** Raw (debit-positive) sums per account computed from the backup's lines. */
  signedSums: Map<string, number>;
}

function bad(message: string): never {
  throw new LedgerError('invalid_backup', message);
}

/** Validate a backup (string or parsed object) without touching any database. */
export function validateBackup(input: unknown): BackupValidation {
  let obj: unknown = input;
  if (typeof input === 'string') {
    if (Buffer.byteLength(input, 'utf8') > BACKUP_LIMITS.maxBytes) bad('Backup exceeds the 50 MB limit');
    try {
      obj = JSON.parse(input);
    } catch {
      bad('Backup is not valid JSON');
    }
  } else {
    let size = 0;
    try {
      size = Buffer.byteLength(JSON.stringify(input) ?? '', 'utf8');
    } catch {
      bad('Backup is not serialisable');
    }
    if (size > BACKUP_LIMITS.maxBytes) bad('Backup exceeds the 50 MB limit');
  }
  // Prototype-pollution keys never belong in a backup (JSON.parse creates them as own keys).
  const forbidden = (v: unknown, d = 0): boolean => {
    if (d > 4 || v === null || typeof v !== 'object') return false;
    for (const k of Object.keys(v)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return true;
      if (forbidden((v as Record<string, unknown>)[k], d + 1)) return true;
    }
    return false;
  };
  if (forbidden(obj)) bad('Backup contains forbidden keys (__proto__, constructor, prototype)');
  const parsed = BackupSchema.safeParse(obj);
  if (!parsed.success) bad(`Backup structure is invalid: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const b = parsed.data as MidasBackup;
  if (b.schemaVersion > SCHEMA_VERSION) bad(`Backup was made by a newer MIDAS (schema ${b.schemaVersion}); this version supports up to ${SCHEMA_VERSION}`);
  if (!isSupportedCurrency(b.baseCurrency)) bad('Unsupported base currency');

  const schema = schemaColumns();
  const tableCounts: Record<string, number> = {};
  for (const [table, rows] of Object.entries(b.tables)) {
    const cols = schema.get(table);
    if (!cols) bad(`Unknown table "${table.slice(0, 64)}"`);
    if (rows.length > BACKUP_LIMITS.maxRowsPerTable) bad(`Table ${table} has too many rows`);
    const allowed = new Set(cols);
    for (const row of rows) {
      for (const k of Object.keys(row)) if (!allowed.has(k)) bad(`Unknown column "${k.slice(0, 64)}" in table ${table}`);
    }
    tableCounts[table] = rows.length;
  }
  for (const required of ['accounts', 'journal_entries', 'journal_lines']) {
    if (!b.tables[required]) bad(`Backup is missing the ${required} table`);
  }
  if (computeChecksum(b.tables) !== b.checksum) bad('Checksum mismatch: the backup is corrupted or has been modified');

  // ---- double-entry invariants
  const accounts = new Map<string, { type: string; currency: string }>();
  for (const a of b.tables.accounts!) {
    const id = a.id;
    if (typeof id !== 'string' || !id) bad('Account without id');
    if (accounts.has(id)) bad(`Duplicate account id ${id}`);
    if (!ACCOUNT_TYPES.includes(a.type as (typeof ACCOUNT_TYPES)[number])) bad(`Account ${id} has an invalid type`);
    if (typeof a.currency !== 'string' || !isSupportedCurrency(a.currency)) bad(`Account ${id} has an unsupported currency`);
    accounts.set(id, { type: a.type as string, currency: a.currency });
  }
  const entries = new Map<string, { currency: string; gross: number; sum: number; lines: number; reversesId: string | null }>();
  for (const e of b.tables.journal_entries!) {
    const id = e.id;
    if (typeof id !== 'string' || !id) bad('Journal entry without id');
    if (entries.has(id)) bad(`Duplicate journal entry id ${id}`);
    if (typeof e.currency !== 'string' || !isSupportedCurrency(e.currency)) bad(`Entry ${id} has an unsupported currency`);
    if (typeof e.gross_minor !== 'number' || !Number.isSafeInteger(e.gross_minor)) bad(`Entry ${id} has an invalid gross amount`);
    entries.set(id, { currency: e.currency, gross: e.gross_minor, sum: 0, lines: 0, reversesId: (e.reverses_id as string | null) ?? null });
  }
  const lines = b.tables.journal_lines!;
  if (lines.length > BACKUP_LIMITS.maxLines) bad(`Backup exceeds ${BACKUP_LIMITS.maxLines} journal lines`);
  const signedSums = new Map<string, number>();
  const debits = new Map<string, number>();
  for (const l of lines) {
    const entry = entries.get(l.entry_id as string);
    if (!entry) bad(`Line ${String(l.id).slice(0, 40)} references a missing entry`);
    const acct = accounts.get(l.account_id as string);
    if (!acct) bad(`Line ${String(l.id).slice(0, 40)} references a missing account`);
    const amt = l.amount_minor;
    if (typeof amt !== 'number' || !Number.isSafeInteger(amt) || amt === 0) bad(`Line ${String(l.id).slice(0, 40)} has an invalid amount`);
    if (l.currency !== entry.currency || acct.currency !== entry.currency) bad(`Entry ${l.entry_id} mixes currencies`);
    entry.sum += amt;
    entry.lines++;
    if (amt > 0) debits.set(l.entry_id as string, (debits.get(l.entry_id as string) ?? 0) + amt);
    signedSums.set(l.account_id as string, (signedSums.get(l.account_id as string) ?? 0) + amt);
    if (!Number.isSafeInteger(entry.sum)) bad('Amount overflow');
  }
  for (const [id, e] of entries) {
    if (e.lines < 2) bad(`Entry ${id} has fewer than two lines`);
    if (e.sum !== 0) bad(`Entry ${id} is unbalanced by ${e.sum} minor units`);
    if ((debits.get(id) ?? 0) !== e.gross) bad(`Entry ${id} gross amount does not match its lines`);
    if (e.reversesId && !entries.has(e.reversesId)) bad(`Entry ${id} reverses a missing entry`);
  }
  return {
    backup: b,
    stats: { accounts: accounts.size, entries: entries.size, lines: lines.length, tables: tableCounts },
    signedSums,
  };
}

function removeDbFiles(path: string): void {
  for (const p of [path, `${path}-wal`, `${path}-shm`, `${path}-journal`]) {
    try {
      rmSync(p, { force: true });
    } catch {
      /* best effort */
    }
  }
}

export interface RestoreResult {
  path: string;
  accounts: number;
  entries: number;
  lines: number;
  balancesVerified: true;
  backupCreatedAt: string;
  checksum: string;
}

/**
 * Restore a backup into a brand-new database file at `targetPath`. Refuses to touch an
 * existing file. On any failure the partially written file is removed.
 */
export function restoreBackup(input: unknown, targetPath: string): RestoreResult {
  const { backup, stats, signedSums } = validateBackup(input);
  if (existsSync(targetPath) || existsSync(`${targetPath}-wal`)) {
    throw new LedgerError('target_exists', 'Restore target already exists; MIDAS never overwrites an existing space');
  }
  // exclusive create closes the check-then-create race
  try {
    closeSync(openSync(targetPath, 'wx'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new LedgerError('target_exists', 'Restore target already exists; MIDAS never overwrites an existing space');
    }
    throw e;
  }
  let space: Space | null = null;
  try {
    space = openSpace(targetPath);
    const db = space.db;
    const schema = schemaColumns();
    tx(db, () => {
      db.exec('PRAGMA defer_foreign_keys = ON');
      for (const [table, cols] of schema) {
        const rows = backup.tables[table];
        if (!rows || rows.length === 0) continue;
        const present = cols.filter((c) => rows.some((r) => Object.hasOwn(r, c)));
        if (present.length === 0) continue;
        const stmt = db.prepare(
          `INSERT INTO "${table}" (${present.map((c) => `"${c}"`).join(', ')}) VALUES (${present.map(() => '?').join(', ')})`,
        );
        for (const r of rows) stmt.run(...present.map((c) => (Object.hasOwn(r, c) ? (r[c] ?? null) : null)));
      }
      if (!space!.getMeta('base_currency')) space!.setMeta('base_currency', backup.baseCurrency);
    });
    const integrity = space.verifyIntegrity();
    if (!integrity.ok) throw new LedgerError('invalid_backup', `Restored ledger failed integrity checks: ${integrity.problems.slice(0, 3).join('; ')}`);
    const fk = all<Record<string, unknown>>(db, 'PRAGMA foreign_key_check');
    if (fk.length > 0) throw new LedgerError('invalid_backup', 'Restored data has broken references');
    // balances recomputed by the engine must equal those computed independently from the backup
    const tb = space.trialBalance();
    const engine = new Map(tb.map((r) => [r.accountId, r.debit - r.credit]));
    for (const [acct, sum] of signedSums) {
      if ((engine.get(acct) ?? 0) !== sum) throw new LedgerError('invalid_backup', `Balance mismatch for account ${acct}`);
    }
    for (const [acct, sum] of engine) {
      if ((signedSums.get(acct) ?? 0) !== sum) throw new LedgerError('invalid_backup', `Balance mismatch for account ${acct}`);
    }
    tx(db, () => {
      space!.emit('space.restored', null, {
        description: `Restored from backup created ${backup.createdAt}`,
        count: stats.entries,
      });
      space!.audit('system', 'space.restored', 'space', null, {
        backupCreatedAt: backup.createdAt,
        checksum: backup.checksum,
        schemaVersion: backup.schemaVersion,
        ...stats,
      });
    });
    space.close();
    space = null;
    return {
      path: targetPath,
      accounts: stats.accounts,
      entries: stats.entries,
      lines: stats.lines,
      balancesVerified: true,
      backupCreatedAt: backup.createdAt,
      checksum: backup.checksum,
    };
  } catch (e) {
    space?.close();
    removeDbFiles(targetPath);
    throw e;
  }
}


// ---------------------------------------------------------------------------------------------
// Password-encrypted portable backups
//
// Standard primitives from node:crypto only — no custom cryptography:
//   key  = scrypt(passphrase NFKC, salt[16 random bytes], N=2^15, r=8, p=1) → 32 bytes
//   data = AES-256-GCM(key, iv[12 random bytes], plaintext = backup JSON, AAD = canonical header)
// The header (format, version, KDF parameters, salt, cipher, iv) is authenticated as AAD, so
// tampering with any field — or the ciphertext or tag — makes decryption fail.
// ---------------------------------------------------------------------------------------------

export const ENCRYPTED_FORMAT = 'midas-backup-encrypted' as const;
const KDF = { name: 'scrypt', N: 2 ** 15, r: 8, p: 1 } as const;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

export interface EncryptedBackup {
  format: typeof ENCRYPTED_FORMAT;
  version: 1;
  kdf: { name: 'scrypt'; N: number; r: number; p: number; salt: string };
  cipher: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
  notice: string;
}

const EncryptedSchema = z
  .object({
    format: z.literal(ENCRYPTED_FORMAT),
    version: z.literal(1),
    kdf: z.object({ name: z.literal('scrypt'), N: z.literal(KDF.N), r: z.literal(KDF.r), p: z.literal(KDF.p), salt: z.string().regex(/^[A-Za-z0-9+/]{22}==$/) }).strict(),
    cipher: z.literal('aes-256-gcm'),
    iv: z.string().regex(/^[A-Za-z0-9+/]{16}$/),
    tag: z.string().regex(/^[A-Za-z0-9+/]{22}==$/),
    ciphertext: z.string().max(Math.ceil((BACKUP_LIMITS.maxBytes * 4) / 3) + 4),
    notice: z.string().max(1000).optional(),
  })
  .strict();

function headerAad(e: Pick<EncryptedBackup, 'format' | 'version' | 'kdf' | 'cipher' | 'iv'>): Buffer {
  return Buffer.from(stableStringify({ format: e.format, version: e.version, kdf: e.kdf, cipher: e.cipher, iv: e.iv }), 'utf8');
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase.normalize('NFKC'), salt, 32, { N: KDF.N, r: KDF.r, p: KDF.p, maxmem: SCRYPT_MAXMEM });
}

export function isEncryptedBackup(input: unknown): boolean {
  return typeof input === 'object' && input !== null && (input as { format?: unknown }).format === ENCRYPTED_FORMAT;
}

/** Encrypt a backup with a passphrase (≥ 10 characters). A fresh salt and IV are used every time. */
export function encryptBackup(b: MidasBackup, passphrase: string): EncryptedBackup {
  if (typeof passphrase !== 'string' || passphrase.length < 10) bad('Backup passphrase must be at least 10 characters');
  if (passphrase.length > 256) bad('Backup passphrase is too long');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const head = { format: ENCRYPTED_FORMAT, version: 1 as const, kdf: { ...KDF, salt: salt.toString('base64') }, cipher: 'aes-256-gcm' as const, iv: iv.toString('base64') };
  const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  cipher.setAAD(headerAad(head));
  const ct = Buffer.concat([cipher.update(serializeBackup(b), 'utf8'), cipher.final()]);
  return {
    ...head,
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ct.toString('base64'),
    notice: 'Encrypted MIDAS backup (scrypt + AES-256-GCM). Without the passphrase it cannot be restored. MIDAS cannot recover a lost passphrase.',
  };
}

/** Decrypt and parse an encrypted backup. Wrong passphrase or any tampering → `invalid_backup`. */
export function decryptBackup(input: unknown, passphrase: string): unknown {
  const parsed = EncryptedSchema.safeParse(input);
  if (!parsed.success) bad('Not a valid encrypted MIDAS backup');
  const e = parsed.data;
  if (typeof passphrase !== 'string' || passphrase.length === 0) bad('This backup is encrypted — enter its passphrase');
  let plain: string;
  try {
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(passphrase, Buffer.from(e.kdf.salt, 'base64')), Buffer.from(e.iv, 'base64'));
    decipher.setAAD(headerAad(e));
    decipher.setAuthTag(Buffer.from(e.tag, 'base64'));
    plain = Buffer.concat([decipher.update(Buffer.from(e.ciphertext, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    bad('Could not decrypt the backup: the passphrase is wrong or the file was modified');
  }
  try {
    return JSON.parse(plain);
  } catch {
    bad('Decrypted backup is not valid JSON');
  }
}
