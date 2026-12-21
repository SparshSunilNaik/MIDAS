import type { Db } from './sqlite.ts';

/**
 * Schema migrations for a MIDAS *space* database (one SQLite file per finance space).
 * Posted journal lines and audit records are protected by triggers: they can never be
 * updated or deleted. Corrections are made with reversing entries.
 */
export const SPACE_MIGRATIONS: string[] = [
  /* v1 */ `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','income','expense')),
    subtype TEXT NOT NULL,
    currency TEXT NOT NULL,
    icon TEXT,
    color TEXT,
    is_system INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (type, name)
  );

  CREATE TABLE journal_entries (
    id TEXT PRIMARY KEY,
    seq INTEGER NOT NULL UNIQUE,
    date TEXT NOT NULL,
    description TEXT NOT NULL,
    payee TEXT,
    memo TEXT,
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    currency TEXT NOT NULL,
    gross_minor INTEGER NOT NULL CHECK (gross_minor > 0),
    created_at TEXT NOT NULL,
    posted_at TEXT NOT NULL,
    reverses_id TEXT UNIQUE REFERENCES journal_entries(id),
    import_batch_id TEXT,
    import_row_no INTEGER,
    recurring_id TEXT,
    proposal_id TEXT,
    idempotency_key TEXT UNIQUE
  );
  CREATE INDEX je_date ON journal_entries(date, seq);
  CREATE INDEX je_batch ON journal_entries(import_batch_id);

  CREATE TABLE journal_lines (
    id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL REFERENCES journal_entries(id),
    line_no INTEGER NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    amount_minor INTEGER NOT NULL CHECK (amount_minor <> 0),
    currency TEXT NOT NULL,
    memo TEXT,
    UNIQUE (entry_id, line_no)
  );
  CREATE INDEX jl_account ON journal_lines(account_id);
  CREATE INDEX jl_entry ON journal_lines(entry_id);

  CREATE TRIGGER journal_entries_no_update BEFORE UPDATE ON journal_entries
    BEGIN SELECT RAISE(ABORT, 'posted journal entries are immutable; post a reversal instead'); END;
  CREATE TRIGGER journal_entries_no_delete BEFORE DELETE ON journal_entries
    BEGIN SELECT RAISE(ABORT, 'posted journal entries cannot be deleted; post a reversal instead'); END;
  CREATE TRIGGER journal_lines_no_update BEFORE UPDATE ON journal_lines
    BEGIN SELECT RAISE(ABORT, 'posted journal lines are immutable'); END;
  CREATE TRIGGER journal_lines_no_delete BEFORE DELETE ON journal_lines
    BEGIN SELECT RAISE(ABORT, 'posted journal lines cannot be deleted'); END;

  CREATE TABLE line_reconciliation (
    line_id TEXT PRIMARY KEY REFERENCES journal_lines(id),
    status TEXT NOT NULL CHECK (status IN ('cleared','reconciled')),
    statement_date TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details TEXT NOT NULL DEFAULT '{}'
  );
  CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
  CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;

  CREATE TABLE domain_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL,
    type TEXT NOT NULL,
    entry_id TEXT,
    payload TEXT NOT NULL
  );

  CREATE TABLE idempotency (
    key TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE budgets (
    id TEXT PRIMARY KEY,
    category_id TEXT NOT NULL REFERENCES accounts(id),
    start_month TEXT NOT NULL,
    amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
    currency TEXT NOT NULL,
    rollover INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (category_id, start_month)
  );

  CREATE TABLE goals (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    target_minor INTEGER NOT NULL CHECK (target_minor > 0),
    currency TEXT NOT NULL,
    deadline TEXT,
    account_id TEXT REFERENCES accounts(id),
    created_at TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE goal_movements (
    id TEXT PRIMARY KEY,
    goal_id TEXT NOT NULL REFERENCES goals(id),
    date TEXT NOT NULL,
    amount_minor INTEGER NOT NULL CHECK (amount_minor <> 0),
    note TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TRIGGER goal_movements_no_update BEFORE UPDATE ON goal_movements
    BEGIN SELECT RAISE(ABORT, 'goal movements are immutable'); END;
  CREATE TRIGGER goal_movements_no_delete BEFORE DELETE ON goal_movements
    BEGIN SELECT RAISE(ABORT, 'goal movements are immutable'); END;

  CREATE TABLE recurring (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    op_type TEXT NOT NULL CHECK (op_type IN ('income','expense','transfer')),
    amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
    currency TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    counter_id TEXT NOT NULL REFERENCES accounts(id),
    frequency TEXT NOT NULL CHECK (frequency IN ('daily','weekly','monthly','yearly')),
    interval_n INTEGER NOT NULL DEFAULT 1 CHECK (interval_n BETWEEN 1 AND 366),
    anchor_date TEXT NOT NULL,
    end_date TEXT,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    next_due TEXT,
    auto_post INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE recurring_runs (
    recurring_id TEXT NOT NULL REFERENCES recurring(id),
    due_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('posted','skipped')),
    entry_id TEXT,
    at TEXT NOT NULL,
    PRIMARY KEY (recurring_id, due_date)
  );

  CREATE TABLE import_batches (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_sha256 TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    mapping TEXT NOT NULL,
    row_count INTEGER NOT NULL,
    posted_count INTEGER NOT NULL,
    duplicate_count INTEGER NOT NULL,
    error_count INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('committed','rolled_back')),
    rolled_back_at TEXT
  );
  CREATE TABLE import_rows (
    batch_id TEXT NOT NULL REFERENCES import_batches(id),
    row_no INTEGER NOT NULL,
    account_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    external_id TEXT,
    status TEXT NOT NULL,
    entry_id TEXT,
    message TEXT,
    PRIMARY KEY (batch_id, row_no)
  );
  CREATE INDEX import_rows_fp ON import_rows(account_id, fingerprint);
  CREATE INDEX import_rows_ext ON import_rows(account_id, external_id);

  CREATE TABLE scenarios (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    spec TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE holdings (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    symbol TEXT,
    asset_class TEXT NOT NULL,
    currency TEXT NOT NULL,
    created_at TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE holding_trades (
    id TEXT PRIMARY KEY,
    holding_id TEXT NOT NULL REFERENCES holdings(id),
    date TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('buy','sell')),
    quantity TEXT NOT NULL,
    unit_price TEXT NOT NULL,
    fees_minor INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE holding_prices (
    id TEXT PRIMARY KEY,
    holding_id TEXT NOT NULL REFERENCES holdings(id),
    date TEXT NOT NULL,
    unit_price TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL
  );

  CREATE TABLE ai_reports (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT,
    task TEXT NOT NULL,
    status TEXT NOT NULL,
    report TEXT,
    evidence TEXT,
    error TEXT,
    duration_ms INTEGER
  );
  CREATE TABLE ai_proposals (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    origin TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    rationale TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','failed')),
    decided_at TEXT,
    result TEXT
  );
  `,
  /* v2 — v1.0: additive only; existing rows and posted history are untouched */ `
  ALTER TABLE goals ADD COLUMN theme TEXT NOT NULL DEFAULT 'auto';
  CREATE TABLE templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    operation TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    use_count INTEGER NOT NULL DEFAULT 0
  );
  `,
];

export function migrate(db: Db): void {
  const current = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let v = current; v < SPACE_MIGRATIONS.length; v++) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(SPACE_MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

export const SCHEMA_VERSION = SPACE_MIGRATIONS.length;
