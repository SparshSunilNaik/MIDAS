/**
 * A MIDAS "space" is one self-contained finance book stored in its own SQLite file.
 * This module owns the authoritative ledger: accounts, atomic posting, reversals,
 * idempotency, domain events and the audit trail.
 */
import { createHash } from 'node:crypto';
import type { AccountRef, DomainEvent, EventPayload, EventType } from '../core/city.ts';
import { newId } from '../core/ids.ts';
import {
  type Account,
  type AccountType,
  ACCOUNT_SUBTYPES,
  ACCOUNT_TYPES,
  type EntryKind,
  type EntrySource,
  grossAmount,
  type JournalDraft,
  LedgerError,
  naturalBalance,
  type Operation,
  operationToDraft,
  reversalDraft,
  validateDraft,
} from '../core/ledger.ts';
import { isSupportedCurrency } from '../core/money.ts';
import { migrate } from './schema.ts';
import { all, type Db, get, nowIso, openDb, type Param, run, tx } from './sqlite.ts';

export type Actor = 'user' | 'import' | 'recurring' | 'ai-approved' | 'system' | 'showcase' | 'mcp';

export interface AccountRow {
  id: string;
  name: string;
  type: AccountType;
  subtype: string;
  currency: string;
  icon: string | null;
  color: string | null;
  is_system: number;
  archived: number;
  sort: number;
  created_at: string;
}

export interface EntryLine {
  id: string;
  lineNo: number;
  accountId: string;
  accountName: string;
  accountType: AccountType;
  accountSubtype: string;
  amount: number;
  currency: string;
  memo: string | null;
  reconciliation: 'uncleared' | 'cleared' | 'reconciled';
}

export interface Entry {
  id: string;
  seq: number;
  date: string;
  description: string;
  payee: string | null;
  memo: string | null;
  kind: EntryKind;
  source: EntrySource;
  currency: string;
  gross: number;
  createdAt: string;
  postedAt: string;
  reversesId: string | null;
  reversedById: string | null;
  importBatchId: string | null;
  recurringId: string | null;
  proposalId: string | null;
  idempotencyKey: string | null;
  lines: EntryLine[];
}

export interface PostResult {
  entry: Entry;
  event: DomainEvent | null;
  replayed: boolean;
}

export interface PostOptions {
  source?: EntrySource;
  actor?: Actor;
  idempotencyKey?: string | null;
  importBatchId?: string | null;
  importRowNo?: number | null;
  recurringId?: string | null;
  proposalId?: string | null;
  eventType?: EventType;
  /** Skip the post-commit hooks (budget alerts). Used by bulk loaders. */
  quiet?: boolean;
  /** Do not emit a per-entry domain event (bulk imports emit one batch event instead). */
  silentEvent?: boolean;
}

export function hashRequest(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  const keys = Object.keys(v as Record<string, unknown>)
    .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify((v as Record<string, unknown>)[k])).join(',') + '}';
}

type PostHook = (space: Space, result: PostResult) => void;

export class Space {
  db: Db;
  path: string;
  private postHooks: PostHook[] = [];

  constructor(path: string) {
    this.path = path;
    this.db = openDb(path);
    migrate(this.db);
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      /* already closed */
    }
  }

  onPosted(hook: PostHook): void {
    this.postHooks.push(hook);
  }

  // ------------------------------------------------------------------ meta
  getMeta(key: string): string | null {
    return get<{ value: string }>(this.db, 'SELECT value FROM meta WHERE key = ?', key)?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    run(this.db, 'INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }

  get baseCurrency(): string {
    return this.getMeta('base_currency') ?? 'INR';
  }

  // ------------------------------------------------------------------ audit & events
  audit(actor: Actor, action: string, entityType: string, entityId: string | null, details: unknown = {}): void {
    run(
      this.db,
      'INSERT INTO audit_log (at, actor, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?)',
      nowIso(),
      actor,
      action,
      entityType,
      entityId,
      JSON.stringify(details),
    );
  }

  emit(type: EventType, entryId: string | null, payload: EventPayload): DomainEvent {
    const id = newId('evt');
    const at = nowIso();
    const r = run(
      this.db,
      'INSERT INTO domain_events (id, at, type, entry_id, payload) VALUES (?, ?, ?, ?, ?)',
      id,
      at,
      type,
      entryId,
      JSON.stringify(payload),
    );
    return { seq: Number(r.lastInsertRowid), id, at, type, entryId, payload };
  }

  events(afterSeq = 0, limit = 100): DomainEvent[] {
    const rows = all<{ seq: number; id: string; at: string; type: EventType; entry_id: string | null; payload: string }>(
      this.db,
      'SELECT * FROM domain_events WHERE seq > ? ORDER BY seq ASC LIMIT ?',
      afterSeq,
      Math.min(Math.max(limit, 1), 500),
    );
    return rows.map((r) => ({ seq: r.seq, id: r.id, at: r.at, type: r.type, entryId: r.entry_id, payload: JSON.parse(r.payload) }));
  }

  recentEvents(limit = 30): DomainEvent[] {
    const rows = all<{ seq: number; id: string; at: string; type: EventType; entry_id: string | null; payload: string }>(
      this.db,
      'SELECT * FROM domain_events ORDER BY seq DESC LIMIT ?',
      Math.min(Math.max(limit, 1), 200),
    );
    return rows.map((r) => ({ seq: r.seq, id: r.id, at: r.at, type: r.type, entryId: r.entry_id, payload: JSON.parse(r.payload) }));
  }

  getEvent(id: string): DomainEvent | null {
    const r = get<{ seq: number; id: string; at: string; type: EventType; entry_id: string | null; payload: string }>(
      this.db,
      'SELECT * FROM domain_events WHERE id = ?',
      id,
    );
    return r ? { seq: r.seq, id: r.id, at: r.at, type: r.type, entryId: r.entry_id, payload: JSON.parse(r.payload) } : null;
  }

  latestEventSeq(): number {
    return get<{ s: number | null }>(this.db, 'SELECT MAX(seq) s FROM domain_events')?.s ?? 0;
  }

  auditLog(opts: { entityId?: string; limit?: number; offset?: number } = {}) {
    const params: Param[] = [];
    let where = '';
    if (opts.entityId) {
      where = 'WHERE entity_id = ?';
      params.push(opts.entityId);
    }
    params.push(Math.min(opts.limit ?? 100, 500), opts.offset ?? 0);
    return all<{ id: number; at: string; actor: string; action: string; entity_type: string; entity_id: string | null; details: string }>(
      this.db,
      `SELECT * FROM audit_log ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      ...params,
    ).map((r) => ({ ...r, details: JSON.parse(r.details) }));
  }

  // ------------------------------------------------------------------ idempotency
  /**
   * Execute `fn` at most once per key. A retried request with the same key and identical
   * payload returns the stored result; a different payload under the same key is rejected.
   * Must be called inside a transaction so the key and the effect commit together.
   */
  idempotent<T>(scope: string, key: string | null | undefined, request: unknown, fn: () => T): { result: T; replayed: boolean } {
    if (!key) return { result: fn(), replayed: false };
    if (key.length > 200) throw new LedgerError('invalid_idempotency_key', 'Idempotency key too long');
    const hash = hashRequest(request);
    const existing = get<{ scope: string; request_hash: string; result: string }>(
      this.db,
      'SELECT scope, request_hash, result FROM idempotency WHERE key = ?',
      key,
    );
    if (existing) {
      if (existing.scope !== scope || existing.request_hash !== hash) {
        throw new LedgerError('idempotency_conflict', 'This request key was already used for a different operation');
      }
      return { result: JSON.parse(existing.result) as T, replayed: true };
    }
    const result = fn();
    run(
      this.db,
      'INSERT INTO idempotency (key, scope, request_hash, result, created_at) VALUES (?, ?, ?, ?, ?)',
      key,
      scope,
      hash,
      JSON.stringify(result),
      nowIso(),
    );
    return { result, replayed: false };
  }

  // ------------------------------------------------------------------ accounts
  private mapAccount(r: AccountRow): Account & { sort: number; createdAt: string } {
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      subtype: r.subtype,
      currency: r.currency,
      archived: !!r.archived,
      isSystem: !!r.is_system,
      icon: r.icon,
      color: r.color,
      sort: r.sort,
      createdAt: r.created_at,
    };
  }

  accounts(includeArchived = true) {
    return all<AccountRow>(
      this.db,
      `SELECT * FROM accounts ${includeArchived ? '' : 'WHERE archived = 0'} ORDER BY type, sort, name`,
    ).map((r) => this.mapAccount(r));
  }

  accountMap(): Map<string, Account> {
    return new Map(this.accounts().map((a) => [a.id, a]));
  }

  account(id: string) {
    const r = get<AccountRow>(this.db, 'SELECT * FROM accounts WHERE id = ?', id);
    return r ? this.mapAccount(r) : null;
  }

  accountByName(type: AccountType, name: string) {
    const r = get<AccountRow>(this.db, 'SELECT * FROM accounts WHERE type = ? AND name = ? COLLATE NOCASE', type, name);
    return r ? this.mapAccount(r) : null;
  }

  createAccount(
    input: { name: string; type: AccountType; subtype?: string; currency?: string; icon?: string | null; color?: string | null; isSystem?: boolean; id?: string },
    actor: Actor = 'user',
  ) {
    const name = input.name.trim();
    if (!name || name.length > 80) throw new LedgerError('invalid_name', 'Account name must be 1–80 characters');
    if (!ACCOUNT_TYPES.includes(input.type)) throw new LedgerError('invalid_type', 'Invalid account type');
    const subtype = input.subtype ?? (input.type === 'income' || input.type === 'expense' ? 'category' : 'other');
    if (!(ACCOUNT_SUBTYPES[input.type] as readonly string[]).includes(subtype)) {
      throw new LedgerError('invalid_subtype', `Invalid subtype "${subtype}" for ${input.type}`);
    }
    const currency = input.currency ?? this.baseCurrency;
    if (!isSupportedCurrency(currency)) throw new LedgerError('invalid_currency', `Unsupported currency ${currency}`);
    if (this.accountByName(input.type, name)) {
      throw new LedgerError('duplicate_account', `An ${input.type} account named "${name}" already exists`);
    }
    const id = input.id ?? newId('acc');
    return tx(this.db, () => {
      const sort = (get<{ m: number | null }>(this.db, 'SELECT MAX(sort) m FROM accounts WHERE type = ?', input.type)?.m ?? 0) + 1;
      run(
        this.db,
        'INSERT INTO accounts (id, name, type, subtype, currency, icon, color, is_system, archived, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)',
        id,
        name,
        input.type,
        subtype,
        currency,
        input.icon ?? null,
        input.color ?? null,
        input.isSystem ? 1 : 0,
        sort,
        nowIso(),
      );
      this.audit(actor, 'account.created', 'account', id, { name, type: input.type, subtype, currency });
      return this.account(id)!;
    });
  }

  updateAccount(id: string, patch: { name?: string; archived?: boolean; icon?: string | null; color?: string | null }, actor: Actor = 'user') {
    const acct = this.account(id);
    if (!acct) throw new LedgerError('not_found', 'Account not found');
    return tx(this.db, () => {
      if (patch.name !== undefined) {
        const name = patch.name.trim();
        if (!name || name.length > 80) throw new LedgerError('invalid_name', 'Account name must be 1–80 characters');
        const dupe = this.accountByName(acct.type, name);
        if (dupe && dupe.id !== id) throw new LedgerError('duplicate_account', 'Another account already has that name');
        run(this.db, 'UPDATE accounts SET name = ? WHERE id = ?', name, id);
      }
      if (patch.archived !== undefined) {
        if (acct.isSystem && patch.archived) throw new LedgerError('system_account', 'System accounts cannot be archived');
        run(this.db, 'UPDATE accounts SET archived = ? WHERE id = ?', patch.archived ? 1 : 0, id);
      }
      if (patch.icon !== undefined) run(this.db, 'UPDATE accounts SET icon = ? WHERE id = ?', patch.icon, id);
      if (patch.color !== undefined) run(this.db, 'UPDATE accounts SET color = ? WHERE id = ?', patch.color, id);
      this.audit(actor, 'account.updated', 'account', id, { before: acct, patch });
      return this.account(id)!;
    });
  }

  /** Ensure the standard equity account used for opening balances exists. */
  openingEquity(currency = this.baseCurrency) {
    const name = currency === this.baseCurrency ? 'Opening Balances' : `Opening Balances (${currency})`;
    return this.accountByName('equity', name) ?? this.createAccount({ name, type: 'equity', subtype: 'opening', currency, isSystem: true }, 'system');
  }

  // ------------------------------------------------------------------ posting
  /** Validate and atomically post a journal draft. */
  post(draft: JournalDraft, opts: PostOptions = {}): PostResult {
    const source = opts.source ?? 'manual';
    const actor = opts.actor ?? 'user';
    const out = tx(this.db, () =>
      this.idempotent('post', opts.idempotencyKey, { draft, source }, () => {
        const accounts = this.accountMap();
        validateDraft(draft, accounts);
        if (draft.reversesId) {
          const orig = get<{ id: string }>(this.db, 'SELECT id FROM journal_entries WHERE id = ?', draft.reversesId);
          if (!orig) throw new LedgerError('not_found', 'Entry to reverse not found');
          const already = get<{ id: string }>(this.db, 'SELECT id FROM journal_entries WHERE reverses_id = ?', draft.reversesId);
          if (already) throw new LedgerError('already_reversed', 'This entry has already been reversed');
          const isReversal = get<{ r: string | null }>(this.db, 'SELECT reverses_id r FROM journal_entries WHERE id = ?', draft.reversesId);
          if (isReversal?.r) throw new LedgerError('reverse_reversal', 'A reversal cannot itself be reversed; post a new entry instead');
        }
        const id = newId('je');
        const seq = (get<{ m: number | null }>(this.db, 'SELECT MAX(seq) m FROM journal_entries')?.m ?? 0) + 1;
        const now = nowIso();
        const gross = grossAmount(draft.lines);
        run(
          this.db,
          `INSERT INTO journal_entries (id, seq, date, description, payee, memo, kind, source, currency, gross_minor,
             created_at, posted_at, reverses_id, import_batch_id, import_row_no, recurring_id, proposal_id, idempotency_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          seq,
          draft.date,
          draft.description.trim(),
          draft.payee?.trim() || null,
          draft.memo?.trim() || null,
          draft.kind,
          source,
          draft.currency,
          gross,
          now,
          now,
          draft.reversesId ?? null,
          opts.importBatchId ?? null,
          opts.importRowNo ?? null,
          opts.recurringId ?? null,
          opts.proposalId ?? null,
          opts.idempotencyKey ?? null,
        );
        const ins = this.db.prepare(
          'INSERT INTO journal_lines (id, entry_id, line_no, account_id, amount_minor, currency, memo) VALUES (?, ?, ?, ?, ?, ?, ?)',
        );
        draft.lines.forEach((l, i) => {
          ins.run(newId('jl'), id, i + 1, l.accountId, l.amount, draft.currency, l.memo ?? null);
        });
        // Defence in depth: verify the persisted lines balance before committing.
        const check = get<{ s: number; n: number }>(
          this.db,
          'SELECT COALESCE(SUM(amount_minor),0) s, COUNT(*) n FROM journal_lines WHERE entry_id = ?',
          id,
        )!;
        if (check.s !== 0 || check.n !== draft.lines.length) {
          throw new LedgerError('unbalanced', 'Persisted entry failed the balance check');
        }
        // Domain event for the city: primary credited account → primary debited account.
        const credit = [...draft.lines].filter((l) => l.amount < 0).sort((a, b) => a.amount - b.amount)[0]!;
        const debit = [...draft.lines].filter((l) => l.amount > 0).sort((a, b) => b.amount - a.amount)[0]!;
        const ref = (aid: string): AccountRef => {
          const a = accounts.get(aid)!;
          return { id: a.id, name: a.name, type: a.type, subtype: a.subtype };
        };
        const eventType: EventType = draft.reversesId ? 'entry.reversed' : (opts.eventType ?? 'entry.posted');
        const event = opts.silentEvent ? null : this.emit(eventType, id, {
          kind: draft.kind,
          amount: gross,
          currency: draft.currency,
          description: draft.description.trim(),
          date: draft.date,
          from: ref(credit.accountId),
          to: ref(debit.accountId),
          reversesId: draft.reversesId ?? undefined,
          source,
        });
        this.audit(actor, draft.reversesId ? 'entry.reversed' : 'entry.posted', 'journal_entry', id, {
          kind: draft.kind,
          source,
          gross,
          currency: draft.currency,
          reversesId: draft.reversesId ?? null,
          idempotencyKey: opts.idempotencyKey ?? null,
          eventId: event?.id ?? null,
        });
        return { entryId: id, eventId: event?.id ?? null };
      }),
    );
    const entry = this.entry(out.result.entryId)!;
    const event = out.result.eventId ? this.getEvent(out.result.eventId) : null;
    const result: PostResult = { entry, event, replayed: out.replayed };
    if (!out.replayed && !opts.quiet) {
      for (const h of this.postHooks) {
        try {
          h(this, result);
        } catch {
          /* hooks are advisory; they must never undo a committed posting */
        }
      }
    }
    return result;
  }

  postOperation(op: Operation, opts: PostOptions = {}): PostResult {
    const draft = operationToDraft(op, this.accountMap());
    return this.post(draft, opts);
  }

  reverse(entryId: string, opts: { date: string; reason?: string; idempotencyKey?: string | null; actor?: Actor }): PostResult {
    const original = this.entry(entryId);
    if (!original) throw new LedgerError('not_found', 'Entry not found');
    const draft = reversalDraft(
      { id: original.id, date: original.date, description: original.description, currency: original.currency, lines: original.lines },
      opts.date,
      opts.reason ?? '',
    );
    return this.post(draft, { source: 'manual', actor: opts.actor ?? 'user', idempotencyKey: opts.idempotencyKey });
  }

  // ------------------------------------------------------------------ queries
  private hydrateEntries(rows: EntryRowRaw[]): Entry[] {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const lines = all<{
      id: string;
      entry_id: string;
      line_no: number;
      account_id: string;
      amount_minor: number;
      currency: string;
      memo: string | null;
      name: string;
      type: AccountType;
      subtype: string;
      rstatus: string | null;
    }>(
      this.db,
      `SELECT l.*, a.name, a.type, a.subtype, r.status rstatus FROM journal_lines l
         JOIN accounts a ON a.id = l.account_id
         LEFT JOIN line_reconciliation r ON r.line_id = l.id
       WHERE l.entry_id IN (${placeholders}) ORDER BY l.entry_id, l.line_no`,
      ...ids,
    );
    const byEntry = new Map<string, EntryLine[]>();
    for (const l of lines) {
      const arr = byEntry.get(l.entry_id) ?? [];
      arr.push({
        id: l.id,
        lineNo: l.line_no,
        accountId: l.account_id,
        accountName: l.name,
        accountType: l.type,
        accountSubtype: l.subtype,
        amount: l.amount_minor,
        currency: l.currency,
        memo: l.memo,
        reconciliation: (l.rstatus as 'cleared' | 'reconciled' | null) ?? 'uncleared',
      });
      byEntry.set(l.entry_id, arr);
    }
    return rows.map((r) => ({
      id: r.id,
      seq: r.seq,
      date: r.date,
      description: r.description,
      payee: r.payee,
      memo: r.memo,
      kind: r.kind as EntryKind,
      source: r.source as EntrySource,
      currency: r.currency,
      gross: r.gross_minor,
      createdAt: r.created_at,
      postedAt: r.posted_at,
      reversesId: r.reverses_id,
      reversedById: r.reversed_by_id,
      importBatchId: r.import_batch_id,
      recurringId: r.recurring_id,
      proposalId: r.proposal_id,
      idempotencyKey: r.idempotency_key,
      lines: byEntry.get(r.id) ?? [],
    }));
  }

  entry(id: string): Entry | null {
    const rows = all<EntryRowRaw>(
      this.db,
      `SELECT e.*, (SELECT x.id FROM journal_entries x WHERE x.reverses_id = e.id) reversed_by_id
         FROM journal_entries e WHERE e.id = ?`,
      id,
    );
    return this.hydrateEntries(rows)[0] ?? null;
  }

  listEntries(f: EntryFilter = {}): { entries: Entry[]; total: number } {
    const where: string[] = [];
    const params: Param[] = [];
    if (f.from) {
      where.push('e.date >= ?');
      params.push(f.from);
    }
    if (f.to) {
      where.push('e.date <= ?');
      params.push(f.to);
    }
    if (f.kind) {
      where.push('e.kind = ?');
      params.push(f.kind);
    }
    if (f.source) {
      where.push('e.source = ?');
      params.push(f.source);
    }
    if (f.batchId) {
      where.push('e.import_batch_id = ?');
      params.push(f.batchId);
    }
    if (f.accountId) {
      where.push('EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id AND l.account_id = ?)');
      params.push(f.accountId);
    }
    if (f.search) {
      const q = `%${f.search.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
      where.push("(e.description LIKE ? ESCAPE '\\' OR e.payee LIKE ? ESCAPE '\\' OR e.memo LIKE ? ESCAPE '\\' OR e.id = ?)");
      params.push(q, q, q, f.search);
    }
    if (f.reconciliation && f.accountId) {
      if (f.reconciliation === 'uncleared') {
        where.push(
          'EXISTS (SELECT 1 FROM journal_lines l LEFT JOIN line_reconciliation r ON r.line_id = l.id WHERE l.entry_id = e.id AND l.account_id = ? AND r.status IS NULL)',
        );
      } else {
        where.push(
          'EXISTS (SELECT 1 FROM journal_lines l JOIN line_reconciliation r ON r.line_id = l.id WHERE l.entry_id = e.id AND l.account_id = ? AND r.status = ?)',
        );
      }
      params.push(f.accountId);
      if (f.reconciliation !== 'uncleared') params.push(f.reconciliation);
    }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = get<{ n: number }>(this.db, `SELECT COUNT(*) n FROM journal_entries e ${w}`, ...params)!.n;
    const limit = Math.min(Math.max(f.limit ?? 50, 1), 500);
    const offset = Math.max(f.offset ?? 0, 0);
    const order = f.order === 'asc' ? 'ASC' : 'DESC';
    const rows = all<EntryRowRaw>(
      this.db,
      `SELECT e.*, (SELECT x.id FROM journal_entries x WHERE x.reverses_id = e.id) reversed_by_id
         FROM journal_entries e ${w} ORDER BY e.date ${order}, e.seq ${order} LIMIT ? OFFSET ?`,
      ...params,
      limit,
      offset,
    );
    return { entries: this.hydrateEntries(rows), total };
  }

  /** Natural-sign balances per account, optionally as of a date (inclusive). */
  balances(asOf?: string): Map<string, number> {
    const rows = asOf
      ? all<{ account_id: string; s: number }>(
          this.db,
          `SELECT l.account_id, SUM(l.amount_minor) s FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
            WHERE e.date <= ? GROUP BY l.account_id`,
          asOf,
        )
      : all<{ account_id: string; s: number }>(this.db, 'SELECT account_id, SUM(amount_minor) s FROM journal_lines GROUP BY account_id');
    const accts = this.accountMap();
    const out = new Map<string, number>();
    for (const a of accts.values()) out.set(a.id, 0);
    for (const r of rows) {
      const a = accts.get(r.account_id);
      if (a) out.set(r.account_id, naturalBalance(a.type, r.s));
    }
    return out;
  }

  /** Raw signed sums per account — debit-positive. Sum over all accounts is always zero. */
  trialBalance(): { accountId: string; debit: number; credit: number }[] {
    return all<{ account_id: string; d: number; c: number }>(
      this.db,
      `SELECT account_id,
              SUM(CASE WHEN amount_minor > 0 THEN amount_minor ELSE 0 END) d,
              SUM(CASE WHEN amount_minor < 0 THEN -amount_minor ELSE 0 END) c
         FROM journal_lines GROUP BY account_id`,
    ).map((r) => ({ accountId: r.account_id, debit: r.d, credit: r.c }));
  }

  /** Global invariant checks used by tests, restore validation and the health endpoint. */
  verifyIntegrity(): { ok: boolean; problems: string[] } {
    const problems: string[] = [];
    const unbalanced = all<{ entry_id: string; s: number }>(
      this.db,
      'SELECT entry_id, SUM(amount_minor) s FROM journal_lines GROUP BY entry_id HAVING s <> 0',
    );
    for (const u of unbalanced) problems.push(`Entry ${u.entry_id} is unbalanced by ${u.s}`);
    const orphan = all<{ id: string }>(
      this.db,
      'SELECT e.id FROM journal_entries e WHERE (SELECT COUNT(*) FROM journal_lines l WHERE l.entry_id = e.id) < 2',
    );
    for (const o of orphan) problems.push(`Entry ${o.id} has fewer than two lines`);
    const grossMismatch = all<{ id: string }>(
      this.db,
      `SELECT e.id FROM journal_entries e WHERE e.gross_minor <>
         (SELECT SUM(amount_minor) FROM journal_lines l WHERE l.entry_id = e.id AND amount_minor > 0)`,
    );
    for (const g of grossMismatch) problems.push(`Entry ${g.id} gross amount mismatch`);
    const curMismatch = all<{ id: string }>(
      this.db,
      `SELECT DISTINCT l.entry_id id FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
         JOIN accounts a ON a.id = l.account_id WHERE l.currency <> e.currency OR a.currency <> e.currency`,
    );
    for (const c of curMismatch) problems.push(`Entry ${c.id} mixes currencies`);
    const perCurrency = all<{ currency: string; s: number }>(
      this.db,
      'SELECT currency, SUM(amount_minor) s FROM journal_lines GROUP BY currency HAVING s <> 0',
    );
    for (const p of perCurrency) problems.push(`Ledger in ${p.currency} does not balance (${p.s})`);
    return { ok: problems.length === 0, problems };
  }

  // ------------------------------------------------------------------ reconciliation
  setReconciliation(lineIds: string[], status: 'uncleared' | 'cleared' | 'reconciled', statementDate: string | null, actor: Actor = 'user') {
    if (lineIds.length === 0 || lineIds.length > 1000) throw new LedgerError('invalid_request', 'Provide 1–1000 line ids');
    return tx(this.db, () => {
      for (const id of lineIds) {
        const exists = get<{ id: string }>(this.db, 'SELECT id FROM journal_lines WHERE id = ?', id);
        if (!exists) throw new LedgerError('not_found', `Line ${id} not found`);
        if (status === 'uncleared') run(this.db, 'DELETE FROM line_reconciliation WHERE line_id = ?', id);
        else
          run(
            this.db,
            `INSERT INTO line_reconciliation (line_id, status, statement_date, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(line_id) DO UPDATE SET status = excluded.status, statement_date = excluded.statement_date, updated_at = excluded.updated_at`,
            id,
            status,
            statementDate,
            nowIso(),
          );
      }
      this.audit(actor, 'reconciliation.updated', 'journal_line', null, { lineIds, status, statementDate });
      this.emit('reconcile.updated', null, { status, count: lineIds.length });
      return { updated: lineIds.length };
    });
  }

  /** Cleared/reconciled balance of an account, for statement matching. */
  reconciliationSummary(accountId: string) {
    const acct = this.account(accountId);
    if (!acct) throw new LedgerError('not_found', 'Account not found');
    const rows = all<{ status: string | null; s: number; n: number }>(
      this.db,
      `SELECT r.status, SUM(l.amount_minor) s, COUNT(*) n FROM journal_lines l LEFT JOIN line_reconciliation r ON r.line_id = l.id
         WHERE l.account_id = ? GROUP BY r.status`,
      accountId,
    );
    const pick = (st: string | null) => rows.find((r) => r.status === st);
    const nat = (v?: { s: number }) => naturalBalance(acct.type, v?.s ?? 0);
    return {
      accountId,
      currency: acct.currency,
      reconciled: nat(pick('reconciled')),
      cleared: nat(pick('cleared')),
      uncleared: nat(pick(null)),
      unclearedCount: pick(null)?.n ?? 0,
      total: nat(pick('reconciled')) + nat(pick('cleared')) + nat(pick(null)),
    };
  }
}

interface EntryRowRaw {
  id: string;
  seq: number;
  date: string;
  description: string;
  payee: string | null;
  memo: string | null;
  kind: string;
  source: string;
  currency: string;
  gross_minor: number;
  created_at: string;
  posted_at: string;
  reverses_id: string | null;
  reversed_by_id: string | null;
  import_batch_id: string | null;
  recurring_id: string | null;
  proposal_id: string | null;
  idempotency_key: string | null;
}

export interface EntryFilter {
  from?: string;
  to?: string;
  kind?: string;
  source?: string;
  accountId?: string;
  batchId?: string;
  search?: string;
  reconciliation?: 'uncleared' | 'cleared' | 'reconciled';
  limit?: number;
  offset?: number;
  order?: 'asc' | 'desc';
}
