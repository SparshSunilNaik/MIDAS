-- MIDAS v0.9.0 synthetic space database dump (schema v1). Fictional data only.
PRAGMA foreign_keys=OFF;
BEGIN;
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
CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    details TEXT NOT NULL DEFAULT '{}'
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
CREATE TABLE domain_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL,
    type TEXT NOT NULL,
    entry_id TEXT,
    payload TEXT NOT NULL
  );
CREATE TABLE goal_movements (
    id TEXT PRIMARY KEY,
    goal_id TEXT NOT NULL REFERENCES goals(id),
    date TEXT NOT NULL,
    amount_minor INTEGER NOT NULL CHECK (amount_minor <> 0),
    note TEXT,
    created_at TEXT NOT NULL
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
CREATE TABLE holding_prices (
    id TEXT PRIMARY KEY,
    holding_id TEXT NOT NULL REFERENCES holdings(id),
    date TEXT NOT NULL,
    unit_price TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL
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
CREATE TABLE holdings (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    symbol TEXT,
    asset_class TEXT NOT NULL,
    currency TEXT NOT NULL,
    created_at TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0
  );
CREATE TABLE idempotency (
    key TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL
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
CREATE TABLE line_reconciliation (
    line_id TEXT PRIMARY KEY REFERENCES journal_lines(id),
    status TEXT NOT NULL CHECK (status IN ('cleared','reconciled')),
    statement_date TEXT,
    updated_at TEXT NOT NULL
  );
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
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
CREATE TABLE scenarios (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    spec TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7XRFVZGKBNDX8VF01R','Fixture Bank','asset','bank','INR',NULL,NULL,0,0,1,'2026-12-21T21:25:00.285Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7XRFVZGKBNDX8VF01S','Fixture Cash','asset','cash','INR',NULL,NULL,0,0,2,'2026-12-21T21:25:00.285Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7XRFVZGKBNDX8VF01T','Fixture Savings','asset','savings','INR',NULL,NULL,0,0,3,'2026-12-21T21:25:00.285Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7XRFVZGKBNDX8VF01V','Fixture Fund','asset','investment','INR',NULL,NULL,0,0,4,'2026-12-21T21:25:00.285Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7XRFVZGKBNDX8VF01W','Fixture Card','liability','credit_card','INR',NULL,NULL,0,0,1,'2026-12-21T21:25:00.285Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7XRFVZGKBNDX8VF01X','Fixture Loan','liability','loan','INR',NULL,NULL,0,0,2,'2026-12-21T21:25:00.285Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7XRFVZGKBNDX8VF01Y','Fixture USD','asset','bank','USD',NULL,NULL,0,0,5,'2026-12-21T21:25:00.285Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7XRFVZGKBNDX8VF01Z','Pay','income','category','INR',NULL,NULL,0,0,1,'2026-12-21T21:25:00.285Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7XRFVZGKBNDX8VF020','Food','expense','category','INR',NULL,NULL,0,0,1,'2026-12-21T21:25:00.285Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7YSXDF355Z1YBE5Y40','Rent','expense','category','INR',NULL,NULL,0,0,2,'2026-12-21T21:25:00.286Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7YSXDF355Z1YBE5Y41','Loan Interest','expense','category','INR',NULL,NULL,0,0,3,'2026-12-21T21:25:00.286Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7YSXDF355Z1YBE5Y42','Opening Balances','equity','opening','INR',NULL,NULL,1,0,1,'2026-12-21T21:25:00.286Z');
INSERT INTO "accounts" ("id","name","type","subtype","currency","icon","color","is_system","archived","sort","created_at") VALUES ('acc_01MAD7WN7YSXDF355Z1YBE5Y4F','Opening Balances (USD)','equity','opening','USD',NULL,NULL,1,0,2,'2026-12-21T21:25:00.286Z');
INSERT INTO "ai_proposals" ("id","created_at","origin","kind","payload","rationale","status","decided_at","result") VALUES ('prop_01MAD7WN8B6YJJH2VR87EX36S6','2026-12-21T21:25:00.299Z','analyst','budget','{"categoryId":"acc_01MAD7WN7XRFVZGKBNDX8VF020","month":"2026-12","amount":"7500.00","rollover":false,"preview":"Set Food budget from 2026-12 to 7500.00 INR"}','fixture','pending',NULL,NULL);
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (1,'2026-12-21T21:25:00.285Z','user','account.created','account','acc_01MAD7WN7XRFVZGKBNDX8VF01R','{"name":"Fixture Bank","type":"asset","subtype":"bank","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (2,'2026-12-21T21:25:00.285Z','user','account.created','account','acc_01MAD7WN7XRFVZGKBNDX8VF01S','{"name":"Fixture Cash","type":"asset","subtype":"cash","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (3,'2026-12-21T21:25:00.285Z','user','account.created','account','acc_01MAD7WN7XRFVZGKBNDX8VF01T','{"name":"Fixture Savings","type":"asset","subtype":"savings","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (4,'2026-12-21T21:25:00.285Z','user','account.created','account','acc_01MAD7WN7XRFVZGKBNDX8VF01V','{"name":"Fixture Fund","type":"asset","subtype":"investment","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (5,'2026-12-21T21:25:00.285Z','user','account.created','account','acc_01MAD7WN7XRFVZGKBNDX8VF01W','{"name":"Fixture Card","type":"liability","subtype":"credit_card","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (6,'2026-12-21T21:25:00.285Z','user','account.created','account','acc_01MAD7WN7XRFVZGKBNDX8VF01X','{"name":"Fixture Loan","type":"liability","subtype":"loan","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (7,'2026-12-21T21:25:00.285Z','user','account.created','account','acc_01MAD7WN7XRFVZGKBNDX8VF01Y','{"name":"Fixture USD","type":"asset","subtype":"bank","currency":"USD"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (8,'2026-12-21T21:25:00.285Z','user','account.created','account','acc_01MAD7WN7XRFVZGKBNDX8VF01Z','{"name":"Pay","type":"income","subtype":"category","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (9,'2026-12-21T21:25:00.285Z','user','account.created','account','acc_01MAD7WN7XRFVZGKBNDX8VF020','{"name":"Food","type":"expense","subtype":"category","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (10,'2026-12-21T21:25:00.286Z','user','account.created','account','acc_01MAD7WN7YSXDF355Z1YBE5Y40','{"name":"Rent","type":"expense","subtype":"category","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (11,'2026-12-21T21:25:00.286Z','user','account.created','account','acc_01MAD7WN7YSXDF355Z1YBE5Y41','{"name":"Loan Interest","type":"expense","subtype":"category","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (12,'2026-12-21T21:25:00.286Z','system','account.created','account','acc_01MAD7WN7YSXDF355Z1YBE5Y42','{"name":"Opening Balances","type":"equity","subtype":"opening","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (13,'2026-12-21T21:25:00.286Z','user','entry.posted','journal_entry','je_01MAD7WN7YSXDF355Z1YBE5Y43','{"kind":"opening","source":"manual","gross":8000000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN7YSXDF355Z1YBE5Y46"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (14,'2026-12-21T21:25:00.286Z','user','entry.posted','journal_entry','je_01MAD7WN7YSXDF355Z1YBE5Y47','{"kind":"opening","source":"manual","gross":5000000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN7YSXDF355Z1YBE5Y4A"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (15,'2026-12-21T21:25:00.286Z','user','entry.posted','journal_entry','je_01MAD7WN7YSXDF355Z1YBE5Y4B','{"kind":"opening","source":"manual","gross":20000000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN7YSXDF355Z1YBE5Y4E"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (16,'2026-12-21T21:25:00.286Z','system','account.created','account','acc_01MAD7WN7YSXDF355Z1YBE5Y4F','{"name":"Opening Balances (USD)","type":"equity","subtype":"opening","currency":"USD"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (17,'2026-12-21T21:25:00.287Z','user','entry.posted','journal_entry','je_01MAD7WN7YSXDF355Z1YBE5Y4G','{"kind":"opening","source":"manual","gross":12345,"currency":"USD","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN7ZX3HAXW8BNAHC9BHT"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (18,'2026-12-21T21:25:00.287Z','user','entry.posted','journal_entry','je_01MAD7WN7ZX3HAXW8BNAHC9BHV','{"kind":"income","source":"manual","gross":9000000,"currency":"INR","reversesId":null,"idempotencyKey":"fx-pay-2026-09","eventId":"evt_01MAD7WN7ZX3HAXW8BNAHC9BHY"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (19,'2026-12-21T21:25:00.287Z','user','entry.posted','journal_entry','je_01MAD7WN7ZX3HAXW8BNAHC9BHZ','{"kind":"expense","source":"manual","gross":2500000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN7ZX3HAXW8BNAHC9BJ2"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (20,'2026-12-21T21:25:00.287Z','user','entry.posted','journal_entry','je_01MAD7WN7ZX3HAXW8BNAHC9BJ3','{"kind":"expense","source":"manual","gross":632145,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN7ZX3HAXW8BNAHC9BJ6"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (21,'2026-12-21T21:25:00.287Z','user','entry.posted','journal_entry','je_01MAD7WN7ZX3HAXW8BNAHC9BJ7','{"kind":"transfer","source":"manual","gross":632145,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN7ZX3HAXW8BNAHC9BJA"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (22,'2026-12-21T21:25:00.288Z','user','entry.posted','journal_entry','je_01MAD7WN802XC9HHPR6SN40GJ8','{"kind":"transfer","source":"manual","gross":1000000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN802XC9HHPR6SN40GJB"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (23,'2026-12-21T21:25:00.288Z','user','entry.posted','journal_entry','je_01MAD7WN802XC9HHPR6SN40GJC','{"kind":"repayment","source":"manual","gross":1200000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN802XC9HHPR6SN40GJG"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (24,'2026-12-21T21:25:00.288Z','user','entry.posted','journal_entry','je_01MAD7WN802XC9HHPR6SN40GJH','{"kind":"income","source":"manual","gross":9000000,"currency":"INR","reversesId":null,"idempotencyKey":"fx-pay-2026-10","eventId":"evt_01MAD7WN802XC9HHPR6SN40GJM"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (25,'2026-12-21T21:25:00.288Z','user','entry.posted','journal_entry','je_01MAD7WN802XC9HHPR6SN40GJN','{"kind":"expense","source":"manual","gross":2500000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN802XC9HHPR6SN40GJR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (26,'2026-12-21T21:25:00.288Z','user','entry.posted','journal_entry','je_01MAD7WN802XC9HHPR6SN40GJS','{"kind":"expense","source":"manual","gross":632145,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN802XC9HHPR6SN40GJW"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (27,'2026-12-21T21:25:00.289Z','user','entry.posted','journal_entry','je_01MAD7WN81HNWT9C9B2GS8R8KS','{"kind":"transfer","source":"manual","gross":632145,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN81HNWT9C9B2GS8R8KW"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (28,'2026-12-21T21:25:00.289Z','user','entry.posted','journal_entry','je_01MAD7WN81HNWT9C9B2GS8R8KX','{"kind":"transfer","source":"manual","gross":1000000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN81HNWT9C9B2GS8R8M0"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (29,'2026-12-21T21:25:00.289Z','user','entry.posted','journal_entry','je_01MAD7WN81HNWT9C9B2GS8R8M1','{"kind":"repayment","source":"manual","gross":1200000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN81HNWT9C9B2GS8R8M5"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (30,'2026-12-21T21:25:00.289Z','user','entry.posted','journal_entry','je_01MAD7WN81HNWT9C9B2GS8R8M6','{"kind":"income","source":"manual","gross":9000000,"currency":"INR","reversesId":null,"idempotencyKey":"fx-pay-2026-11","eventId":"evt_01MAD7WN81HNWT9C9B2GS8R8M9"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (31,'2026-12-21T21:25:00.289Z','user','entry.posted','journal_entry','je_01MAD7WN81HNWT9C9B2GS8R8MA','{"kind":"expense","source":"manual","gross":2500000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN81HNWT9C9B2GS8R8MD"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (32,'2026-12-21T21:25:00.290Z','user','entry.posted','journal_entry','je_01MAD7WN82CFTF24P5DJWAA9PE','{"kind":"expense","source":"manual","gross":632145,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN82CFTF24P5DJWAA9PH"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (33,'2026-12-21T21:25:00.290Z','user','entry.posted','journal_entry','je_01MAD7WN82CFTF24P5DJWAA9PJ','{"kind":"transfer","source":"manual","gross":632145,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN82CFTF24P5DJWAA9PN"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (34,'2026-12-21T21:25:00.290Z','user','entry.posted','journal_entry','je_01MAD7WN82CFTF24P5DJWAA9PP','{"kind":"transfer","source":"manual","gross":1000000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN82CFTF24P5DJWAA9PS"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (35,'2026-12-21T21:25:00.290Z','user','entry.posted','journal_entry','je_01MAD7WN82CFTF24P5DJWAA9PT','{"kind":"repayment","source":"manual","gross":1200000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN82CFTF24P5DJWAA9PY"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (36,'2026-12-21T21:25:00.290Z','user','entry.posted','journal_entry','je_01MAD7WN82CFTF24P5DJWAA9PZ','{"kind":"income","source":"manual","gross":9000000,"currency":"INR","reversesId":null,"idempotencyKey":"fx-pay-2026-12","eventId":"evt_01MAD7WN82CFTF24P5DJWAA9Q2"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (37,'2026-12-21T21:25:00.291Z','user','entry.posted','journal_entry','je_01MAD7WN83ZAJJ1Z98K6KMNF8G','{"kind":"expense","source":"manual","gross":2500000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN83ZAJJ1Z98K6KMNF8K"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (38,'2026-12-21T21:25:00.291Z','user','entry.posted','journal_entry','je_01MAD7WN83ZAJJ1Z98K6KMNF8M','{"kind":"expense","source":"manual","gross":632145,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN83ZAJJ1Z98K6KMNF8Q"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (39,'2026-12-21T21:25:00.291Z','user','entry.posted','journal_entry','je_01MAD7WN83ZAJJ1Z98K6KMNF8R','{"kind":"transfer","source":"manual","gross":632145,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN83ZAJJ1Z98K6KMNF8V"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (40,'2026-12-21T21:25:00.291Z','user','entry.posted','journal_entry','je_01MAD7WN83ZAJJ1Z98K6KMNF8W','{"kind":"transfer","source":"manual","gross":1000000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN83ZAJJ1Z98K6KMNF8Z"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (41,'2026-12-21T21:25:00.292Z','user','entry.posted','journal_entry','je_01MAD7WN83ZAJJ1Z98K6KMNF90','{"kind":"repayment","source":"manual","gross":1200000,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN84N6VHW25S4WAYK1PH"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (42,'2026-12-21T21:25:00.292Z','user','entry.posted','journal_entry','je_01MAD7WN84N6VHW25S4WAYK1PJ','{"kind":"expense","source":"manual","gross":99900,"currency":"INR","reversesId":null,"idempotencyKey":null,"eventId":"evt_01MAD7WN84N6VHW25S4WAYK1PN"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (43,'2026-12-21T21:25:00.292Z','user','entry.reversed','journal_entry','je_01MAD7WN84N6VHW25S4WAYK1PP','{"kind":"reversal","source":"manual","gross":99900,"currency":"INR","reversesId":"je_01MAD7WN84N6VHW25S4WAYK1PJ","idempotencyKey":null,"eventId":"evt_01MAD7WN84N6VHW25S4WAYK1PS"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (44,'2026-12-21T21:25:00.292Z','user','budget.set','budget','acc_01MAD7WN7XRFVZGKBNDX8VF020','{"month":"2026-10","amount":700000,"rollover":true,"before":null}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (45,'2026-12-21T21:25:00.292Z','user','budget.set','budget','acc_01MAD7WN7YSXDF355Z1YBE5Y40','{"month":"2026-10","amount":2500000,"rollover":false,"before":null}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (46,'2026-12-21T21:25:00.292Z','user','goal.created','goal','goal_01MAD7WN84N6VHW25S4WAYK1PW','{"name":"Emergency Fund (fixture)","target":6000000,"currency":"INR","deadline":null,"accountId":"acc_01MAD7WN7XRFVZGKBNDX8VF01T"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (47,'2026-12-21T21:25:00.293Z','user','goal.created','goal','goal_01MAD7WN85039HACJQ56ZVSP0B','{"name":"Trip (fixture)","target":2000000,"currency":"INR","deadline":"2027-06-30","accountId":"acc_01MAD7WN7XRFVZGKBNDX8VF01T"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (48,'2026-12-21T21:25:00.293Z','user','goal.contributed','goal','goal_01MAD7WN84N6VHW25S4WAYK1PW','{"movementId":"gm_01MAD7WN85039HACJQ56ZVSP0C","amount":3000000,"eventId":"evt_01MAD7WN85039HACJQ56ZVSP0D"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (49,'2026-12-21T21:25:00.293Z','user','goal.contributed','goal','goal_01MAD7WN85039HACJQ56ZVSP0B','{"movementId":"gm_01MAD7WN85039HACJQ56ZVSP0E","amount":900000,"eventId":"evt_01MAD7WN85039HACJQ56ZVSP0F"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (50,'2026-12-21T21:25:00.293Z','user','goal.withdrawn','goal','goal_01MAD7WN85039HACJQ56ZVSP0B','{"movementId":"gm_01MAD7WN85039HACJQ56ZVSP0G","amount":-100000,"eventId":"evt_01MAD7WN85039HACJQ56ZVSP0H"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (51,'2026-12-21T21:25:00.293Z','user','recurring.created','recurring','rec_01MAD7WN85039HACJQ56ZVSP0J','{"name":"Rent schedule","opType":"expense","amount":2500000,"accountId":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","counterId":"acc_01MAD7WN7YSXDF355Z1YBE5Y40","frequency":"monthly","anchorDate":"2026-12-03","timezone":"Asia/Kolkata","interval":1}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (52,'2026-12-21T21:25:00.293Z','user','recurring.skipped','recurring','rec_01MAD7WN85039HACJQ56ZVSP0J','{"dueDate":"2026-12-03","entryId":null}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (53,'2026-12-21T21:25:00.294Z','user','recurring.created','recurring','rec_01MAD7WN86N9YFDBBG285EJRNM','{"name":"Weekly cash","opType":"transfer","amount":50000,"accountId":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","counterId":"acc_01MAD7WN7XRFVZGKBNDX8VF01S","frequency":"weekly","anchorDate":"2026-12-01","timezone":"Asia/Kolkata","autoPost":true,"interval":1}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (54,'2026-12-21T21:25:00.296Z','import','entry.posted','journal_entry','je_01MAD7WN888AMF97XN7CWM1GBC','{"kind":"expense","source":"import","gross":12050,"currency":"INR","reversesId":null,"idempotencyKey":"import:acc_01MAD7WN7XRFVZGKBNDX8VF01R:fp:bd1e40d7162ea1ac8a53ba49011cf4a38ddc55f5ed68d1ea56984c99593b4078","eventId":null}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (55,'2026-12-21T21:25:00.296Z','import','entry.posted','journal_entry','je_01MAD7WN888AMF97XN7CWM1GBF','{"kind":"income","source":"import","gross":4000,"currency":"INR","reversesId":null,"idempotencyKey":"import:acc_01MAD7WN7XRFVZGKBNDX8VF01R:fp:eb46eddf2cf1cd5326a34952857c4b0ab052811ab66558a95c2685bbdea72e73","eventId":null}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (56,'2026-12-21T21:25:00.296Z','import','import.committed','import_batch','imp_01MAD7WN888AMF97XN7CWM1GBB','{"fileName":"fixture.csv","fileSha256":"3c165bd567395142037140589792bf53e151caa42d39ab322b34620e349ee465","accountId":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","rows":2,"posted":2,"duplicates":0,"errors":0,"skipped":0,"inflow":4000,"outflow":12050,"eventId":"evt_01MAD7WN888AMF97XN7CWM1GBJ"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (57,'2026-12-21T21:25:00.297Z','import','entry.posted','journal_entry','je_01MAD7WN89NQC9G380GFJC3KS7','{"kind":"expense","source":"import","gross":7525,"currency":"INR","reversesId":null,"idempotencyKey":"import:acc_01MAD7WN7XRFVZGKBNDX8VF01R:fp:48ea25fc3e31c6ed60c2ebb11b51f663e6b6a728003330a5c254e2cd6a4d8d92","eventId":null}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (58,'2026-12-21T21:25:00.297Z','import','import.committed','import_batch','imp_01MAD7WN89NQC9G380GFJC3KS6','{"fileName":"fixture.csv","fileSha256":"9632ccd0741419a9f6d06c418fbcadc121b219227963c3a6b7b348398c1a2c60","accountId":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","rows":1,"posted":1,"duplicates":0,"errors":0,"skipped":0,"inflow":0,"outflow":7525,"eventId":"evt_01MAD7WN89NQC9G380GFJC3KSA"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (59,'2026-12-21T21:25:00.298Z','user','entry.reversed','journal_entry','je_01MAD7WN8AJKWVHJHA78Y71J0X','{"kind":"reversal","source":"import","gross":7525,"currency":"INR","reversesId":"je_01MAD7WN89NQC9G380GFJC3KS7","idempotencyKey":null,"eventId":null}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (60,'2026-12-21T21:25:00.298Z','user','import.rolled_back','import_batch','imp_01MAD7WN89NQC9G380GFJC3KS6','{"reversed":1,"reversalIds":["je_01MAD7WN8AJKWVHJHA78Y71J0X"],"eventId":"evt_01MAD7WN8AJKWVHJHA78Y71J10"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (61,'2026-12-21T21:25:00.298Z','user','reconciliation.updated','journal_line',NULL,'{"lineIds":["jl_01MAD7WN82CFTF24P5DJWAA9Q0"],"status":"reconciled","statementDate":"2026-12-31"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (62,'2026-12-21T21:25:00.298Z','user','holding.created','holding','hld_01MAD7WN8AJKWVHJHA78Y71J12','{"name":"Fixture Index (synthetic)","symbol":"FXI","assetClass":"mutual_fund","currency":"INR"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (63,'2026-12-21T21:25:00.298Z','user','holding.trade','holding','hld_01MAD7WN8AJKWVHJHA78Y71J12','{"tradeId":"trd_01MAD7WN8AJKWVHJHA78Y71J13","date":"2026-09-10","side":"buy","quantity":"100.5","unitPrice":"99.95","fees":1000}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (64,'2026-12-21T21:25:00.298Z','user','holding.trade','holding','hld_01MAD7WN8AJKWVHJHA78Y71J12','{"tradeId":"trd_01MAD7WN8AJKWVHJHA78Y71J14","date":"2026-11-10","side":"sell","quantity":"20","unitPrice":"105.1","fees":500}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (65,'2026-12-21T21:25:00.299Z','user','holding.price','holding','hld_01MAD7WN8AJKWVHJHA78Y71J12','{"priceId":"prc_01MAD7WN8B6YJJH2VR87EX36S4","date":"2026-12-20","unitPrice":"108.333","source":"manual"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (66,'2026-12-21T21:25:00.299Z','user','scenario.created','scenario','scn_01MAD7WN8B6YJJH2VR87EX36S5','{"name":"Fixture scenario"}');
INSERT INTO "audit_log" ("id","at","actor","action","entity_type","entity_id","details") VALUES (67,'2026-12-21T21:25:00.299Z','system','proposal.created','ai_proposal','prop_01MAD7WN8B6YJJH2VR87EX36S6','{"origin":"analyst","kind":"budget","preview":"Set Food budget from 2026-12 to 7500.00 INR"}');
INSERT INTO "budgets" ("id","category_id","start_month","amount_minor","currency","rollover","created_at") VALUES ('bud_01MAD7WN84N6VHW25S4WAYK1PT','acc_01MAD7WN7XRFVZGKBNDX8VF020','2026-10',700000,'INR',1,'2026-12-21T21:25:00.292Z');
INSERT INTO "budgets" ("id","category_id","start_month","amount_minor","currency","rollover","created_at") VALUES ('bud_01MAD7WN84N6VHW25S4WAYK1PV','acc_01MAD7WN7YSXDF355Z1YBE5Y40','2026-10',2500000,'INR',0,'2026-12-21T21:25:00.292Z');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (1,'evt_01MAD7WN7YSXDF355Z1YBE5Y46','2026-12-21T21:25:00.286Z','entry.posted','je_01MAD7WN7YSXDF355Z1YBE5Y43','{"kind":"opening","amount":8000000,"currency":"INR","description":"Open bank","date":"2026-09-01","from":{"id":"acc_01MAD7WN7YSXDF355Z1YBE5Y42","name":"Opening Balances","type":"equity","subtype":"opening"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (2,'evt_01MAD7WN7YSXDF355Z1YBE5Y4A','2026-12-21T21:25:00.286Z','entry.posted','je_01MAD7WN7YSXDF355Z1YBE5Y47','{"kind":"opening","amount":5000000,"currency":"INR","description":"Open savings","date":"2026-09-01","from":{"id":"acc_01MAD7WN7YSXDF355Z1YBE5Y42","name":"Opening Balances","type":"equity","subtype":"opening"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01T","name":"Fixture Savings","type":"asset","subtype":"savings"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (3,'evt_01MAD7WN7YSXDF355Z1YBE5Y4E','2026-12-21T21:25:00.286Z','entry.posted','je_01MAD7WN7YSXDF355Z1YBE5Y4B','{"kind":"opening","amount":20000000,"currency":"INR","description":"Open loan","date":"2026-09-01","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01X","name":"Fixture Loan","type":"liability","subtype":"loan"},"to":{"id":"acc_01MAD7WN7YSXDF355Z1YBE5Y42","name":"Opening Balances","type":"equity","subtype":"opening"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (4,'evt_01MAD7WN7ZX3HAXW8BNAHC9BHT','2026-12-21T21:25:00.287Z','entry.posted','je_01MAD7WN7YSXDF355Z1YBE5Y4G','{"kind":"opening","amount":12345,"currency":"USD","description":"Open USD","date":"2026-09-01","from":{"id":"acc_01MAD7WN7YSXDF355Z1YBE5Y4F","name":"Opening Balances (USD)","type":"equity","subtype":"opening"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01Y","name":"Fixture USD","type":"asset","subtype":"bank"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (5,'evt_01MAD7WN7ZX3HAXW8BNAHC9BHY','2026-12-21T21:25:00.287Z','entry.posted','je_01MAD7WN7ZX3HAXW8BNAHC9BHV','{"kind":"income","amount":9000000,"currency":"INR","description":"Salary (fictional)","date":"2026-09-01","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01Z","name":"Pay","type":"income","subtype":"category"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (6,'evt_01MAD7WN7ZX3HAXW8BNAHC9BJ2','2026-12-21T21:25:00.287Z','entry.posted','je_01MAD7WN7ZX3HAXW8BNAHC9BHZ','{"kind":"expense","amount":2500000,"currency":"INR","description":"Rent (fictional)","date":"2026-09-03","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7YSXDF355Z1YBE5Y40","name":"Rent","type":"expense","subtype":"category"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (7,'evt_01MAD7WN7ZX3HAXW8BNAHC9BJ6','2026-12-21T21:25:00.287Z','entry.posted','je_01MAD7WN7ZX3HAXW8BNAHC9BJ3','{"kind":"expense","amount":632145,"currency":"INR","description":"Groceries (fictional)","date":"2026-09-12","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01W","name":"Fixture Card","type":"liability","subtype":"credit_card"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF020","name":"Food","type":"expense","subtype":"category"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (8,'evt_01MAD7WN7ZX3HAXW8BNAHC9BJA','2026-12-21T21:25:00.287Z','entry.posted','je_01MAD7WN7ZX3HAXW8BNAHC9BJ7','{"kind":"transfer","amount":632145,"currency":"INR","description":"Card bill","date":"2026-09-15","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01W","name":"Fixture Card","type":"liability","subtype":"credit_card"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (9,'evt_01MAD7WN802XC9HHPR6SN40GJB','2026-12-21T21:25:00.288Z','entry.posted','je_01MAD7WN802XC9HHPR6SN40GJ8','{"kind":"transfer","amount":1000000,"currency":"INR","description":"SIP","date":"2026-09-05","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01V","name":"Fixture Fund","type":"asset","subtype":"investment"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (10,'evt_01MAD7WN802XC9HHPR6SN40GJG','2026-12-21T21:25:00.288Z','entry.posted','je_01MAD7WN802XC9HHPR6SN40GJC','{"kind":"repayment","amount":1200000,"currency":"INR","description":"EMI","date":"2026-09-20","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01X","name":"Fixture Loan","type":"liability","subtype":"loan"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (11,'evt_01MAD7WN802XC9HHPR6SN40GJM','2026-12-21T21:25:00.288Z','entry.posted','je_01MAD7WN802XC9HHPR6SN40GJH','{"kind":"income","amount":9000000,"currency":"INR","description":"Salary (fictional)","date":"2026-10-01","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01Z","name":"Pay","type":"income","subtype":"category"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (12,'evt_01MAD7WN802XC9HHPR6SN40GJR','2026-12-21T21:25:00.288Z','entry.posted','je_01MAD7WN802XC9HHPR6SN40GJN','{"kind":"expense","amount":2500000,"currency":"INR","description":"Rent (fictional)","date":"2026-10-03","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7YSXDF355Z1YBE5Y40","name":"Rent","type":"expense","subtype":"category"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (13,'evt_01MAD7WN802XC9HHPR6SN40GJW','2026-12-21T21:25:00.288Z','entry.posted','je_01MAD7WN802XC9HHPR6SN40GJS','{"kind":"expense","amount":632145,"currency":"INR","description":"Groceries (fictional)","date":"2026-10-12","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01W","name":"Fixture Card","type":"liability","subtype":"credit_card"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF020","name":"Food","type":"expense","subtype":"category"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (14,'evt_01MAD7WN81HNWT9C9B2GS8R8KW','2026-12-21T21:25:00.289Z','entry.posted','je_01MAD7WN81HNWT9C9B2GS8R8KS','{"kind":"transfer","amount":632145,"currency":"INR","description":"Card bill","date":"2026-10-15","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01W","name":"Fixture Card","type":"liability","subtype":"credit_card"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (15,'evt_01MAD7WN81HNWT9C9B2GS8R8M0','2026-12-21T21:25:00.289Z','entry.posted','je_01MAD7WN81HNWT9C9B2GS8R8KX','{"kind":"transfer","amount":1000000,"currency":"INR","description":"SIP","date":"2026-10-05","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01V","name":"Fixture Fund","type":"asset","subtype":"investment"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (16,'evt_01MAD7WN81HNWT9C9B2GS8R8M5','2026-12-21T21:25:00.289Z','entry.posted','je_01MAD7WN81HNWT9C9B2GS8R8M1','{"kind":"repayment","amount":1200000,"currency":"INR","description":"EMI","date":"2026-10-20","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01X","name":"Fixture Loan","type":"liability","subtype":"loan"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (17,'evt_01MAD7WN81HNWT9C9B2GS8R8M9','2026-12-21T21:25:00.289Z','entry.posted','je_01MAD7WN81HNWT9C9B2GS8R8M6','{"kind":"income","amount":9000000,"currency":"INR","description":"Salary (fictional)","date":"2026-11-01","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01Z","name":"Pay","type":"income","subtype":"category"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (18,'evt_01MAD7WN81HNWT9C9B2GS8R8MD','2026-12-21T21:25:00.289Z','entry.posted','je_01MAD7WN81HNWT9C9B2GS8R8MA','{"kind":"expense","amount":2500000,"currency":"INR","description":"Rent (fictional)","date":"2026-11-03","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7YSXDF355Z1YBE5Y40","name":"Rent","type":"expense","subtype":"category"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (19,'evt_01MAD7WN82CFTF24P5DJWAA9PH','2026-12-21T21:25:00.290Z','entry.posted','je_01MAD7WN82CFTF24P5DJWAA9PE','{"kind":"expense","amount":632145,"currency":"INR","description":"Groceries (fictional)","date":"2026-11-12","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01W","name":"Fixture Card","type":"liability","subtype":"credit_card"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF020","name":"Food","type":"expense","subtype":"category"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (20,'evt_01MAD7WN82CFTF24P5DJWAA9PN','2026-12-21T21:25:00.290Z','entry.posted','je_01MAD7WN82CFTF24P5DJWAA9PJ','{"kind":"transfer","amount":632145,"currency":"INR","description":"Card bill","date":"2026-11-15","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01W","name":"Fixture Card","type":"liability","subtype":"credit_card"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (21,'evt_01MAD7WN82CFTF24P5DJWAA9PS','2026-12-21T21:25:00.290Z','entry.posted','je_01MAD7WN82CFTF24P5DJWAA9PP','{"kind":"transfer","amount":1000000,"currency":"INR","description":"SIP","date":"2026-11-05","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01V","name":"Fixture Fund","type":"asset","subtype":"investment"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (22,'evt_01MAD7WN82CFTF24P5DJWAA9PY','2026-12-21T21:25:00.290Z','entry.posted','je_01MAD7WN82CFTF24P5DJWAA9PT','{"kind":"repayment","amount":1200000,"currency":"INR","description":"EMI","date":"2026-11-20","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01X","name":"Fixture Loan","type":"liability","subtype":"loan"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (23,'evt_01MAD7WN82CFTF24P5DJWAA9Q2','2026-12-21T21:25:00.290Z','entry.posted','je_01MAD7WN82CFTF24P5DJWAA9PZ','{"kind":"income","amount":9000000,"currency":"INR","description":"Salary (fictional)","date":"2026-12-01","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01Z","name":"Pay","type":"income","subtype":"category"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (24,'evt_01MAD7WN83ZAJJ1Z98K6KMNF8K','2026-12-21T21:25:00.291Z','entry.posted','je_01MAD7WN83ZAJJ1Z98K6KMNF8G','{"kind":"expense","amount":2500000,"currency":"INR","description":"Rent (fictional)","date":"2026-12-03","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7YSXDF355Z1YBE5Y40","name":"Rent","type":"expense","subtype":"category"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (25,'evt_01MAD7WN83ZAJJ1Z98K6KMNF8Q','2026-12-21T21:25:00.291Z','entry.posted','je_01MAD7WN83ZAJJ1Z98K6KMNF8M','{"kind":"expense","amount":632145,"currency":"INR","description":"Groceries (fictional)","date":"2026-12-12","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01W","name":"Fixture Card","type":"liability","subtype":"credit_card"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF020","name":"Food","type":"expense","subtype":"category"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (26,'evt_01MAD7WN83ZAJJ1Z98K6KMNF8V','2026-12-21T21:25:00.291Z','entry.posted','je_01MAD7WN83ZAJJ1Z98K6KMNF8R','{"kind":"transfer","amount":632145,"currency":"INR","description":"Card bill","date":"2026-12-15","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01W","name":"Fixture Card","type":"liability","subtype":"credit_card"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (27,'evt_01MAD7WN83ZAJJ1Z98K6KMNF8Z','2026-12-21T21:25:00.291Z','entry.posted','je_01MAD7WN83ZAJJ1Z98K6KMNF8W','{"kind":"transfer","amount":1000000,"currency":"INR","description":"SIP","date":"2026-12-05","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01V","name":"Fixture Fund","type":"asset","subtype":"investment"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (28,'evt_01MAD7WN84N6VHW25S4WAYK1PH','2026-12-21T21:25:00.292Z','entry.posted','je_01MAD7WN83ZAJJ1Z98K6KMNF90','{"kind":"repayment","amount":1200000,"currency":"INR","description":"EMI","date":"2026-12-20","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01R","name":"Fixture Bank","type":"asset","subtype":"bank"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01X","name":"Fixture Loan","type":"liability","subtype":"loan"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (29,'evt_01MAD7WN84N6VHW25S4WAYK1PN','2026-12-21T21:25:00.292Z','entry.posted','je_01MAD7WN84N6VHW25S4WAYK1PJ','{"kind":"expense","amount":99900,"currency":"INR","description":"Mistake (fictional)","date":"2026-12-05","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01S","name":"Fixture Cash","type":"asset","subtype":"cash"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF020","name":"Food","type":"expense","subtype":"category"},"source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (30,'evt_01MAD7WN84N6VHW25S4WAYK1PS','2026-12-21T21:25:00.292Z','entry.reversed','je_01MAD7WN84N6VHW25S4WAYK1PP','{"kind":"reversal","amount":99900,"currency":"INR","description":"Reversal: Mistake (fictional)","date":"2026-12-06","from":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF020","name":"Food","type":"expense","subtype":"category"},"to":{"id":"acc_01MAD7WN7XRFVZGKBNDX8VF01S","name":"Fixture Cash","type":"asset","subtype":"cash"},"reversesId":"je_01MAD7WN84N6VHW25S4WAYK1PJ","source":"manual"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (31,'evt_01MAD7WN85039HACJQ56ZVSP0D','2026-12-21T21:25:00.293Z','goal.contributed',NULL,'{"goalId":"goal_01MAD7WN84N6VHW25S4WAYK1PW","goalName":"Emergency Fund (fixture)","amount":3000000,"currency":"INR","date":"2026-10-01","description":"Earmarked for Emergency Fund (fixture)"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (32,'evt_01MAD7WN85039HACJQ56ZVSP0F','2026-12-21T21:25:00.293Z','goal.contributed',NULL,'{"goalId":"goal_01MAD7WN85039HACJQ56ZVSP0B","goalName":"Trip (fixture)","amount":900000,"currency":"INR","date":"2026-11-01","description":"Earmarked for Trip (fixture)"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (33,'evt_01MAD7WN85039HACJQ56ZVSP0H','2026-12-21T21:25:00.293Z','goal.withdrawn',NULL,'{"goalId":"goal_01MAD7WN85039HACJQ56ZVSP0B","goalName":"Trip (fixture)","amount":100000,"currency":"INR","date":"2026-12-01","description":"Released from Trip (fixture)"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (34,'evt_01MAD7WN888AMF97XN7CWM1GBJ','2026-12-21T21:25:00.296Z','import.committed',NULL,'{"batchId":"imp_01MAD7WN888AMF97XN7CWM1GBB","count":2,"currency":"INR","amount":16050,"description":"Imported 2 entries from fixture.csv into Fixture Bank"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (35,'evt_01MAD7WN89NQC9G380GFJC3KSA','2026-12-21T21:25:00.297Z','import.committed',NULL,'{"batchId":"imp_01MAD7WN89NQC9G380GFJC3KS6","count":1,"currency":"INR","amount":7525,"description":"Imported 1 entry from fixture.csv into Fixture Bank"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (36,'evt_01MAD7WN8AJKWVHJHA78Y71J10','2026-12-21T21:25:00.298Z','import.rolled_back',NULL,'{"batchId":"imp_01MAD7WN89NQC9G380GFJC3KS6","count":1,"description":"Rolled back 1 imported entry from fixture.csv"}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (37,'evt_01MAD7WN8AJKWVHJHA78Y71J11','2026-12-21T21:25:00.298Z','reconcile.updated',NULL,'{"status":"reconciled","count":1}');
INSERT INTO "domain_events" ("seq","id","at","type","entry_id","payload") VALUES (38,'evt_01MAD7WN8B6YJJH2VR87EX36S7','2026-12-21T21:25:00.299Z','ai.proposal',NULL,'{"proposalId":"prop_01MAD7WN8B6YJJH2VR87EX36S6","status":"pending","description":"Set Food budget from 2026-12 to 7500.00 INR","provider":"analyst"}');
INSERT INTO "goal_movements" ("id","goal_id","date","amount_minor","note","created_at") VALUES ('gm_01MAD7WN85039HACJQ56ZVSP0C','goal_01MAD7WN84N6VHW25S4WAYK1PW','2026-10-01',3000000,NULL,'2026-12-21T21:25:00.293Z');
INSERT INTO "goal_movements" ("id","goal_id","date","amount_minor","note","created_at") VALUES ('gm_01MAD7WN85039HACJQ56ZVSP0E','goal_01MAD7WN85039HACJQ56ZVSP0B','2026-11-01',900000,NULL,'2026-12-21T21:25:00.293Z');
INSERT INTO "goal_movements" ("id","goal_id","date","amount_minor","note","created_at") VALUES ('gm_01MAD7WN85039HACJQ56ZVSP0G','goal_01MAD7WN85039HACJQ56ZVSP0B','2026-12-01',-100000,NULL,'2026-12-21T21:25:00.293Z');
INSERT INTO "goals" ("id","name","target_minor","currency","deadline","account_id","created_at","archived") VALUES ('goal_01MAD7WN84N6VHW25S4WAYK1PW','Emergency Fund (fixture)',6000000,'INR',NULL,'acc_01MAD7WN7XRFVZGKBNDX8VF01T','2026-12-21T21:25:00.292Z',0);
INSERT INTO "goals" ("id","name","target_minor","currency","deadline","account_id","created_at","archived") VALUES ('goal_01MAD7WN85039HACJQ56ZVSP0B','Trip (fixture)',2000000,'INR','2027-06-30','acc_01MAD7WN7XRFVZGKBNDX8VF01T','2026-12-21T21:25:00.293Z',0);
INSERT INTO "holding_prices" ("id","holding_id","date","unit_price","source","created_at") VALUES ('prc_01MAD7WN8B6YJJH2VR87EX36S4','hld_01MAD7WN8AJKWVHJHA78Y71J12','2026-12-20','108.333','manual','2026-12-21T21:25:00.299Z');
INSERT INTO "holding_trades" ("id","holding_id","date","side","quantity","unit_price","fees_minor","created_at") VALUES ('trd_01MAD7WN8AJKWVHJHA78Y71J13','hld_01MAD7WN8AJKWVHJHA78Y71J12','2026-09-10','buy','100.5','99.95',1000,'2026-12-21T21:25:00.298Z');
INSERT INTO "holding_trades" ("id","holding_id","date","side","quantity","unit_price","fees_minor","created_at") VALUES ('trd_01MAD7WN8AJKWVHJHA78Y71J14','hld_01MAD7WN8AJKWVHJHA78Y71J12','2026-11-10','sell','20','105.1',500,'2026-12-21T21:25:00.298Z');
INSERT INTO "holdings" ("id","name","symbol","asset_class","currency","created_at","archived") VALUES ('hld_01MAD7WN8AJKWVHJHA78Y71J12','Fixture Index (synthetic)','FXI','mutual_fund','INR','2026-12-21T21:25:00.298Z',0);
INSERT INTO "idempotency" ("key","scope","request_hash","result","created_at") VALUES ('fx-pay-2026-09','post','c1f9b09707a462479b41df62b816ef09a22c5900993e52d0148ccfb01da8861a','{"entryId":"je_01MAD7WN7ZX3HAXW8BNAHC9BHV","eventId":"evt_01MAD7WN7ZX3HAXW8BNAHC9BHY"}','2026-12-21T21:25:00.287Z');
INSERT INTO "idempotency" ("key","scope","request_hash","result","created_at") VALUES ('fx-pay-2026-10','post','15ee52a2056d3866168f5c9dd82390e0f739210b87435cfa9c68752fe4153311','{"entryId":"je_01MAD7WN802XC9HHPR6SN40GJH","eventId":"evt_01MAD7WN802XC9HHPR6SN40GJM"}','2026-12-21T21:25:00.288Z');
INSERT INTO "idempotency" ("key","scope","request_hash","result","created_at") VALUES ('fx-pay-2026-11','post','e006e4f0a057e524823708bc86ec1ec09d7ef131a91d82f5bc6b2ae75fd669bb','{"entryId":"je_01MAD7WN81HNWT9C9B2GS8R8M6","eventId":"evt_01MAD7WN81HNWT9C9B2GS8R8M9"}','2026-12-21T21:25:00.289Z');
INSERT INTO "idempotency" ("key","scope","request_hash","result","created_at") VALUES ('fx-pay-2026-12','post','70ecafe501a02265d45492f5794022c4bc279cceffb0e97260cc0d5453f89f6a','{"entryId":"je_01MAD7WN82CFTF24P5DJWAA9PZ","eventId":"evt_01MAD7WN82CFTF24P5DJWAA9Q2"}','2026-12-21T21:25:00.290Z');
INSERT INTO "idempotency" ("key","scope","request_hash","result","created_at") VALUES ('import:acc_01MAD7WN7XRFVZGKBNDX8VF01R:fp:bd1e40d7162ea1ac8a53ba49011cf4a38ddc55f5ed68d1ea56984c99593b4078','post','6d475554466493946c53675686a406f6a7e4daf3ab7a4dabbb48b2c291cbd2bd','{"entryId":"je_01MAD7WN888AMF97XN7CWM1GBC","eventId":null}','2026-12-21T21:25:00.296Z');
INSERT INTO "idempotency" ("key","scope","request_hash","result","created_at") VALUES ('import:acc_01MAD7WN7XRFVZGKBNDX8VF01R:fp:eb46eddf2cf1cd5326a34952857c4b0ab052811ab66558a95c2685bbdea72e73','post','3fa52434b32e5f44a2ed5b137d1578ec8476ed0cd0d02bcae3e2c6eba232bbdf','{"entryId":"je_01MAD7WN888AMF97XN7CWM1GBF","eventId":null}','2026-12-21T21:25:00.296Z');
INSERT INTO "idempotency" ("key","scope","request_hash","result","created_at") VALUES ('import:acc_01MAD7WN7XRFVZGKBNDX8VF01R:fp:48ea25fc3e31c6ed60c2ebb11b51f663e6b6a728003330a5c254e2cd6a4d8d92','post','ea19fe689f4dc0cb6b0d41332b4bec5cfd29c5083d5d3e2300dd28d3b06835bc','{"entryId":"je_01MAD7WN89NQC9G380GFJC3KS7","eventId":null}','2026-12-21T21:25:00.297Z');
INSERT INTO "import_batches" ("id","created_at","file_name","file_sha256","account_id","mapping","row_count","posted_count","duplicate_count","error_count","status","rolled_back_at") VALUES ('imp_01MAD7WN888AMF97XN7CWM1GBB','2026-12-21T21:25:00.296Z','fixture.csv','3c165bd567395142037140589792bf53e151caa42d39ab322b34620e349ee465','acc_01MAD7WN7XRFVZGKBNDX8VF01R','{"mapping":{"date":"Date","description":"Description","amount":"Amount","dateFormat":"YYYY-MM-DD","amountSign":"positive_is_inflow","decimalSeparator":"."},"rules":[],"defaultIncomeCategoryId":"acc_01MAD7WN7XRFVZGKBNDX8VF01Z","defaultExpenseCategoryId":"acc_01MAD7WN7XRFVZGKBNDX8VF020","skipDuplicates":true}',2,2,0,0,'committed',NULL);
INSERT INTO "import_batches" ("id","created_at","file_name","file_sha256","account_id","mapping","row_count","posted_count","duplicate_count","error_count","status","rolled_back_at") VALUES ('imp_01MAD7WN89NQC9G380GFJC3KS6','2026-12-21T21:25:00.297Z','fixture.csv','9632ccd0741419a9f6d06c418fbcadc121b219227963c3a6b7b348398c1a2c60','acc_01MAD7WN7XRFVZGKBNDX8VF01R','{"mapping":{"date":"Date","description":"Description","amount":"Amount","dateFormat":"YYYY-MM-DD","amountSign":"positive_is_inflow","decimalSeparator":"."},"rules":[],"defaultIncomeCategoryId":"acc_01MAD7WN7XRFVZGKBNDX8VF01Z","defaultExpenseCategoryId":"acc_01MAD7WN7XRFVZGKBNDX8VF020","skipDuplicates":true}',1,1,0,0,'rolled_back','2026-12-21T21:25:00.298Z');
INSERT INTO "import_rows" ("batch_id","row_no","account_id","fingerprint","external_id","status","entry_id","message") VALUES ('imp_01MAD7WN888AMF97XN7CWM1GBB',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R','bd1e40d7162ea1ac8a53ba49011cf4a38ddc55f5ed68d1ea56984c99593b4078',NULL,'posted','je_01MAD7WN888AMF97XN7CWM1GBC',NULL);
INSERT INTO "import_rows" ("batch_id","row_no","account_id","fingerprint","external_id","status","entry_id","message") VALUES ('imp_01MAD7WN888AMF97XN7CWM1GBB',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R','eb46eddf2cf1cd5326a34952857c4b0ab052811ab66558a95c2685bbdea72e73',NULL,'posted','je_01MAD7WN888AMF97XN7CWM1GBF',NULL);
INSERT INTO "import_rows" ("batch_id","row_no","account_id","fingerprint","external_id","status","entry_id","message") VALUES ('imp_01MAD7WN89NQC9G380GFJC3KS6',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R','48ea25fc3e31c6ed60c2ebb11b51f663e6b6a728003330a5c254e2cd6a4d8d92',NULL,'posted','je_01MAD7WN89NQC9G380GFJC3KS7',NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN7YSXDF355Z1YBE5Y43',1,'2026-09-01','Open bank',NULL,NULL,'opening','manual','INR',8000000,'2026-12-21T21:25:00.286Z','2026-12-21T21:25:00.286Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN7YSXDF355Z1YBE5Y47',2,'2026-09-01','Open savings',NULL,NULL,'opening','manual','INR',5000000,'2026-12-21T21:25:00.286Z','2026-12-21T21:25:00.286Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN7YSXDF355Z1YBE5Y4B',3,'2026-09-01','Open loan',NULL,NULL,'opening','manual','INR',20000000,'2026-12-21T21:25:00.286Z','2026-12-21T21:25:00.286Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN7YSXDF355Z1YBE5Y4G',4,'2026-09-01','Open USD',NULL,NULL,'opening','manual','USD',12345,'2026-12-21T21:25:00.286Z','2026-12-21T21:25:00.286Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN7ZX3HAXW8BNAHC9BHV',5,'2026-09-01','Salary (fictional)',NULL,NULL,'income','manual','INR',9000000,'2026-12-21T21:25:00.287Z','2026-12-21T21:25:00.287Z',NULL,NULL,NULL,NULL,NULL,'fx-pay-2026-09');
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN7ZX3HAXW8BNAHC9BHZ',6,'2026-09-03','Rent (fictional)',NULL,NULL,'expense','manual','INR',2500000,'2026-12-21T21:25:00.287Z','2026-12-21T21:25:00.287Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN7ZX3HAXW8BNAHC9BJ3',7,'2026-09-12','Groceries (fictional)',NULL,NULL,'expense','manual','INR',632145,'2026-12-21T21:25:00.287Z','2026-12-21T21:25:00.287Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN7ZX3HAXW8BNAHC9BJ7',8,'2026-09-15','Card bill',NULL,NULL,'transfer','manual','INR',632145,'2026-12-21T21:25:00.287Z','2026-12-21T21:25:00.287Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN802XC9HHPR6SN40GJ8',9,'2026-09-05','SIP',NULL,NULL,'transfer','manual','INR',1000000,'2026-12-21T21:25:00.288Z','2026-12-21T21:25:00.288Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN802XC9HHPR6SN40GJC',10,'2026-09-20','EMI',NULL,NULL,'repayment','manual','INR',1200000,'2026-12-21T21:25:00.288Z','2026-12-21T21:25:00.288Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN802XC9HHPR6SN40GJH',11,'2026-10-01','Salary (fictional)',NULL,NULL,'income','manual','INR',9000000,'2026-12-21T21:25:00.288Z','2026-12-21T21:25:00.288Z',NULL,NULL,NULL,NULL,NULL,'fx-pay-2026-10');
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN802XC9HHPR6SN40GJN',12,'2026-10-03','Rent (fictional)',NULL,NULL,'expense','manual','INR',2500000,'2026-12-21T21:25:00.288Z','2026-12-21T21:25:00.288Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN802XC9HHPR6SN40GJS',13,'2026-10-12','Groceries (fictional)',NULL,NULL,'expense','manual','INR',632145,'2026-12-21T21:25:00.288Z','2026-12-21T21:25:00.288Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN81HNWT9C9B2GS8R8KS',14,'2026-10-15','Card bill',NULL,NULL,'transfer','manual','INR',632145,'2026-12-21T21:25:00.289Z','2026-12-21T21:25:00.289Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN81HNWT9C9B2GS8R8KX',15,'2026-10-05','SIP',NULL,NULL,'transfer','manual','INR',1000000,'2026-12-21T21:25:00.289Z','2026-12-21T21:25:00.289Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN81HNWT9C9B2GS8R8M1',16,'2026-10-20','EMI',NULL,NULL,'repayment','manual','INR',1200000,'2026-12-21T21:25:00.289Z','2026-12-21T21:25:00.289Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN81HNWT9C9B2GS8R8M6',17,'2026-11-01','Salary (fictional)',NULL,NULL,'income','manual','INR',9000000,'2026-12-21T21:25:00.289Z','2026-12-21T21:25:00.289Z',NULL,NULL,NULL,NULL,NULL,'fx-pay-2026-11');
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN81HNWT9C9B2GS8R8MA',18,'2026-11-03','Rent (fictional)',NULL,NULL,'expense','manual','INR',2500000,'2026-12-21T21:25:00.289Z','2026-12-21T21:25:00.289Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN82CFTF24P5DJWAA9PE',19,'2026-11-12','Groceries (fictional)',NULL,NULL,'expense','manual','INR',632145,'2026-12-21T21:25:00.290Z','2026-12-21T21:25:00.290Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN82CFTF24P5DJWAA9PJ',20,'2026-11-15','Card bill',NULL,NULL,'transfer','manual','INR',632145,'2026-12-21T21:25:00.290Z','2026-12-21T21:25:00.290Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN82CFTF24P5DJWAA9PP',21,'2026-11-05','SIP',NULL,NULL,'transfer','manual','INR',1000000,'2026-12-21T21:25:00.290Z','2026-12-21T21:25:00.290Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN82CFTF24P5DJWAA9PT',22,'2026-11-20','EMI',NULL,NULL,'repayment','manual','INR',1200000,'2026-12-21T21:25:00.290Z','2026-12-21T21:25:00.290Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN82CFTF24P5DJWAA9PZ',23,'2026-12-01','Salary (fictional)',NULL,NULL,'income','manual','INR',9000000,'2026-12-21T21:25:00.290Z','2026-12-21T21:25:00.290Z',NULL,NULL,NULL,NULL,NULL,'fx-pay-2026-12');
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN83ZAJJ1Z98K6KMNF8G',24,'2026-12-03','Rent (fictional)',NULL,NULL,'expense','manual','INR',2500000,'2026-12-21T21:25:00.291Z','2026-12-21T21:25:00.291Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN83ZAJJ1Z98K6KMNF8M',25,'2026-12-12','Groceries (fictional)',NULL,NULL,'expense','manual','INR',632145,'2026-12-21T21:25:00.291Z','2026-12-21T21:25:00.291Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN83ZAJJ1Z98K6KMNF8R',26,'2026-12-15','Card bill',NULL,NULL,'transfer','manual','INR',632145,'2026-12-21T21:25:00.291Z','2026-12-21T21:25:00.291Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN83ZAJJ1Z98K6KMNF8W',27,'2026-12-05','SIP',NULL,NULL,'transfer','manual','INR',1000000,'2026-12-21T21:25:00.291Z','2026-12-21T21:25:00.291Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN83ZAJJ1Z98K6KMNF90',28,'2026-12-20','EMI',NULL,NULL,'repayment','manual','INR',1200000,'2026-12-21T21:25:00.291Z','2026-12-21T21:25:00.291Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN84N6VHW25S4WAYK1PJ',29,'2026-12-05','Mistake (fictional)',NULL,NULL,'expense','manual','INR',99900,'2026-12-21T21:25:00.292Z','2026-12-21T21:25:00.292Z',NULL,NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN84N6VHW25S4WAYK1PP',30,'2026-12-06','Reversal: Mistake (fictional)',NULL,'fixture reversal','reversal','manual','INR',99900,'2026-12-21T21:25:00.292Z','2026-12-21T21:25:00.292Z','je_01MAD7WN84N6VHW25S4WAYK1PJ',NULL,NULL,NULL,NULL,NULL);
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN888AMF97XN7CWM1GBC',31,'2026-12-08','Fixture Cafe',NULL,NULL,'expense','import','INR',12050,'2026-12-21T21:25:00.296Z','2026-12-21T21:25:00.296Z',NULL,'imp_01MAD7WN888AMF97XN7CWM1GBB',1,NULL,NULL,'import:acc_01MAD7WN7XRFVZGKBNDX8VF01R:fp:bd1e40d7162ea1ac8a53ba49011cf4a38ddc55f5ed68d1ea56984c99593b4078');
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN888AMF97XN7CWM1GBF',32,'2026-12-09','Fixture Refund',NULL,NULL,'income','import','INR',4000,'2026-12-21T21:25:00.296Z','2026-12-21T21:25:00.296Z',NULL,'imp_01MAD7WN888AMF97XN7CWM1GBB',2,NULL,NULL,'import:acc_01MAD7WN7XRFVZGKBNDX8VF01R:fp:eb46eddf2cf1cd5326a34952857c4b0ab052811ab66558a95c2685bbdea72e73');
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN89NQC9G380GFJC3KS7',33,'2026-12-10','Fixture Store',NULL,NULL,'expense','import','INR',7525,'2026-12-21T21:25:00.297Z','2026-12-21T21:25:00.297Z',NULL,'imp_01MAD7WN89NQC9G380GFJC3KS6',1,NULL,NULL,'import:acc_01MAD7WN7XRFVZGKBNDX8VF01R:fp:48ea25fc3e31c6ed60c2ebb11b51f663e6b6a728003330a5c254e2cd6a4d8d92');
INSERT INTO "journal_entries" ("id","seq","date","description","payee","memo","kind","source","currency","gross_minor","created_at","posted_at","reverses_id","import_batch_id","import_row_no","recurring_id","proposal_id","idempotency_key") VALUES ('je_01MAD7WN8AJKWVHJHA78Y71J0X',34,'2026-12-10','Reversal: Fixture Store',NULL,'fixture rollback','reversal','import','INR',7525,'2026-12-21T21:25:00.298Z','2026-12-21T21:25:00.298Z','je_01MAD7WN89NQC9G380GFJC3KS7','imp_01MAD7WN89NQC9G380GFJC3KS6',NULL,NULL,NULL,NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7YSXDF355Z1YBE5Y44','je_01MAD7WN7YSXDF355Z1YBE5Y43',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',8000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7YSXDF355Z1YBE5Y45','je_01MAD7WN7YSXDF355Z1YBE5Y43',2,'acc_01MAD7WN7YSXDF355Z1YBE5Y42',-8000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7YSXDF355Z1YBE5Y48','je_01MAD7WN7YSXDF355Z1YBE5Y47',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01T',5000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7YSXDF355Z1YBE5Y49','je_01MAD7WN7YSXDF355Z1YBE5Y47',2,'acc_01MAD7WN7YSXDF355Z1YBE5Y42',-5000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7YSXDF355Z1YBE5Y4C','je_01MAD7WN7YSXDF355Z1YBE5Y4B',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01X',-20000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7YSXDF355Z1YBE5Y4D','je_01MAD7WN7YSXDF355Z1YBE5Y4B',2,'acc_01MAD7WN7YSXDF355Z1YBE5Y42',20000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7YSXDF355Z1YBE5Y4H','je_01MAD7WN7YSXDF355Z1YBE5Y4G',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01Y',12345,'USD',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7YSXDF355Z1YBE5Y4J','je_01MAD7WN7YSXDF355Z1YBE5Y4G',2,'acc_01MAD7WN7YSXDF355Z1YBE5Y4F',-12345,'USD',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7ZX3HAXW8BNAHC9BHW','je_01MAD7WN7ZX3HAXW8BNAHC9BHV',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',9000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7ZX3HAXW8BNAHC9BHX','je_01MAD7WN7ZX3HAXW8BNAHC9BHV',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01Z',-9000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7ZX3HAXW8BNAHC9BJ0','je_01MAD7WN7ZX3HAXW8BNAHC9BHZ',1,'acc_01MAD7WN7YSXDF355Z1YBE5Y40',2500000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7ZX3HAXW8BNAHC9BJ1','je_01MAD7WN7ZX3HAXW8BNAHC9BHZ',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-2500000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7ZX3HAXW8BNAHC9BJ4','je_01MAD7WN7ZX3HAXW8BNAHC9BJ3',1,'acc_01MAD7WN7XRFVZGKBNDX8VF020',632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7ZX3HAXW8BNAHC9BJ5','je_01MAD7WN7ZX3HAXW8BNAHC9BJ3',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01W',-632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7ZX3HAXW8BNAHC9BJ8','je_01MAD7WN7ZX3HAXW8BNAHC9BJ7',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01W',632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN7ZX3HAXW8BNAHC9BJ9','je_01MAD7WN7ZX3HAXW8BNAHC9BJ7',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJ9','je_01MAD7WN802XC9HHPR6SN40GJ8',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01V',1000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJA','je_01MAD7WN802XC9HHPR6SN40GJ8',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-1000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJD','je_01MAD7WN802XC9HHPR6SN40GJC',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01X',1050000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJE','je_01MAD7WN802XC9HHPR6SN40GJC',2,'acc_01MAD7WN7YSXDF355Z1YBE5Y41',150000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJF','je_01MAD7WN802XC9HHPR6SN40GJC',3,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-1200000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJJ','je_01MAD7WN802XC9HHPR6SN40GJH',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',9000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJK','je_01MAD7WN802XC9HHPR6SN40GJH',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01Z',-9000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJP','je_01MAD7WN802XC9HHPR6SN40GJN',1,'acc_01MAD7WN7YSXDF355Z1YBE5Y40',2500000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJQ','je_01MAD7WN802XC9HHPR6SN40GJN',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-2500000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJT','je_01MAD7WN802XC9HHPR6SN40GJS',1,'acc_01MAD7WN7XRFVZGKBNDX8VF020',632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN802XC9HHPR6SN40GJV','je_01MAD7WN802XC9HHPR6SN40GJS',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01W',-632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8KT','je_01MAD7WN81HNWT9C9B2GS8R8KS',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01W',632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8KV','je_01MAD7WN81HNWT9C9B2GS8R8KS',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8KY','je_01MAD7WN81HNWT9C9B2GS8R8KX',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01V',1000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8KZ','je_01MAD7WN81HNWT9C9B2GS8R8KX',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-1000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8M2','je_01MAD7WN81HNWT9C9B2GS8R8M1',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01X',1050000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8M3','je_01MAD7WN81HNWT9C9B2GS8R8M1',2,'acc_01MAD7WN7YSXDF355Z1YBE5Y41',150000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8M4','je_01MAD7WN81HNWT9C9B2GS8R8M1',3,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-1200000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8M7','je_01MAD7WN81HNWT9C9B2GS8R8M6',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',9000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8M8','je_01MAD7WN81HNWT9C9B2GS8R8M6',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01Z',-9000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8MB','je_01MAD7WN81HNWT9C9B2GS8R8MA',1,'acc_01MAD7WN7YSXDF355Z1YBE5Y40',2500000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN81HNWT9C9B2GS8R8MC','je_01MAD7WN81HNWT9C9B2GS8R8MA',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-2500000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9PF','je_01MAD7WN82CFTF24P5DJWAA9PE',1,'acc_01MAD7WN7XRFVZGKBNDX8VF020',632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9PG','je_01MAD7WN82CFTF24P5DJWAA9PE',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01W',-632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9PK','je_01MAD7WN82CFTF24P5DJWAA9PJ',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01W',632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9PM','je_01MAD7WN82CFTF24P5DJWAA9PJ',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9PQ','je_01MAD7WN82CFTF24P5DJWAA9PP',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01V',1000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9PR','je_01MAD7WN82CFTF24P5DJWAA9PP',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-1000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9PV','je_01MAD7WN82CFTF24P5DJWAA9PT',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01X',1050000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9PW','je_01MAD7WN82CFTF24P5DJWAA9PT',2,'acc_01MAD7WN7YSXDF355Z1YBE5Y41',150000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9PX','je_01MAD7WN82CFTF24P5DJWAA9PT',3,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-1200000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9Q0','je_01MAD7WN82CFTF24P5DJWAA9PZ',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',9000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9Q1','je_01MAD7WN82CFTF24P5DJWAA9PZ',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01Z',-9000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF8H','je_01MAD7WN83ZAJJ1Z98K6KMNF8G',1,'acc_01MAD7WN7YSXDF355Z1YBE5Y40',2500000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF8J','je_01MAD7WN83ZAJJ1Z98K6KMNF8G',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-2500000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF8N','je_01MAD7WN83ZAJJ1Z98K6KMNF8M',1,'acc_01MAD7WN7XRFVZGKBNDX8VF020',632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF8P','je_01MAD7WN83ZAJJ1Z98K6KMNF8M',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01W',-632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF8S','je_01MAD7WN83ZAJJ1Z98K6KMNF8R',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01W',632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF8T','je_01MAD7WN83ZAJJ1Z98K6KMNF8R',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-632145,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF8X','je_01MAD7WN83ZAJJ1Z98K6KMNF8W',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01V',1000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF8Y','je_01MAD7WN83ZAJJ1Z98K6KMNF8W',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-1000000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF91','je_01MAD7WN83ZAJJ1Z98K6KMNF90',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01X',1050000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF92','je_01MAD7WN83ZAJJ1Z98K6KMNF90',2,'acc_01MAD7WN7YSXDF355Z1YBE5Y41',150000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN83ZAJJ1Z98K6KMNF93','je_01MAD7WN83ZAJJ1Z98K6KMNF90',3,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-1200000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN84N6VHW25S4WAYK1PK','je_01MAD7WN84N6VHW25S4WAYK1PJ',1,'acc_01MAD7WN7XRFVZGKBNDX8VF020',99900,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN84N6VHW25S4WAYK1PM','je_01MAD7WN84N6VHW25S4WAYK1PJ',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01S',-99900,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN84N6VHW25S4WAYK1PQ','je_01MAD7WN84N6VHW25S4WAYK1PP',1,'acc_01MAD7WN7XRFVZGKBNDX8VF020',-99900,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN84N6VHW25S4WAYK1PR','je_01MAD7WN84N6VHW25S4WAYK1PP',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01S',99900,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN888AMF97XN7CWM1GBD','je_01MAD7WN888AMF97XN7CWM1GBC',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-12050,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN888AMF97XN7CWM1GBE','je_01MAD7WN888AMF97XN7CWM1GBC',2,'acc_01MAD7WN7XRFVZGKBNDX8VF020',12050,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN888AMF97XN7CWM1GBG','je_01MAD7WN888AMF97XN7CWM1GBF',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',4000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN888AMF97XN7CWM1GBH','je_01MAD7WN888AMF97XN7CWM1GBF',2,'acc_01MAD7WN7XRFVZGKBNDX8VF01Z',-4000,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN89NQC9G380GFJC3KS8','je_01MAD7WN89NQC9G380GFJC3KS7',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',-7525,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN89NQC9G380GFJC3KS9','je_01MAD7WN89NQC9G380GFJC3KS7',2,'acc_01MAD7WN7XRFVZGKBNDX8VF020',7525,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN8AJKWVHJHA78Y71J0Y','je_01MAD7WN8AJKWVHJHA78Y71J0X',1,'acc_01MAD7WN7XRFVZGKBNDX8VF01R',7525,'INR',NULL);
INSERT INTO "journal_lines" ("id","entry_id","line_no","account_id","amount_minor","currency","memo") VALUES ('jl_01MAD7WN8AJKWVHJHA78Y71J0Z','je_01MAD7WN8AJKWVHJHA78Y71J0X',2,'acc_01MAD7WN7XRFVZGKBNDX8VF020',-7525,'INR',NULL);
INSERT INTO "line_reconciliation" ("line_id","status","statement_date","updated_at") VALUES ('jl_01MAD7WN82CFTF24P5DJWAA9Q0','reconciled','2026-12-31','2026-12-21T21:25:00.298Z');
INSERT INTO "meta" ("key","value") VALUES ('base_currency','INR');
INSERT INTO "meta" ("key","value") VALUES ('city_name','Fixture City');
INSERT INTO "recurring" ("id","name","op_type","amount_minor","currency","account_id","counter_id","frequency","interval_n","anchor_date","end_date","timezone","next_due","auto_post","active","created_at","updated_at") VALUES ('rec_01MAD7WN85039HACJQ56ZVSP0J','Rent schedule','expense',2500000,'INR','acc_01MAD7WN7XRFVZGKBNDX8VF01R','acc_01MAD7WN7YSXDF355Z1YBE5Y40','monthly',1,'2026-12-03',NULL,'Asia/Kolkata','2027-01-03',0,1,'2026-12-21T21:25:00.293Z','2026-12-21T21:25:00.293Z');
INSERT INTO "recurring" ("id","name","op_type","amount_minor","currency","account_id","counter_id","frequency","interval_n","anchor_date","end_date","timezone","next_due","auto_post","active","created_at","updated_at") VALUES ('rec_01MAD7WN86N9YFDBBG285EJRNM','Weekly cash','transfer',50000,'INR','acc_01MAD7WN7XRFVZGKBNDX8VF01R','acc_01MAD7WN7XRFVZGKBNDX8VF01S','weekly',1,'2026-12-01',NULL,'Asia/Kolkata','2026-12-01',1,1,'2026-12-21T21:25:00.294Z','2026-12-21T21:25:00.294Z');
INSERT INTO "recurring_runs" ("recurring_id","due_date","status","entry_id","at") VALUES ('rec_01MAD7WN85039HACJQ56ZVSP0J','2026-12-03','skipped',NULL,'2026-12-21T21:25:00.293Z');
INSERT INTO "scenarios" ("id","name","spec","created_at","updated_at") VALUES ('scn_01MAD7WN8B6YJJH2VR87EX36S5','Fixture scenario','{"name":"Fixture scenario","months":6,"incomeGrowthBpPerYear":0,"expenseChanges":[{"categoryId":"acc_01MAD7WN7YSXDF355Z1YBE5Y40","changeBp":1000,"fromMonthOffset":1}],"oneTimeShocks":[],"recurringChanges":[],"debtPlans":[]}','2026-12-21T21:25:00.299Z','2026-12-21T21:25:00.299Z');
CREATE INDEX import_rows_ext ON import_rows(account_id, external_id);
CREATE INDEX import_rows_fp ON import_rows(account_id, fingerprint);
CREATE INDEX je_batch ON journal_entries(import_batch_id);
CREATE INDEX je_date ON journal_entries(date, seq);
CREATE INDEX jl_account ON journal_lines(account_id);
CREATE INDEX jl_entry ON journal_lines(entry_id);
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER goal_movements_no_delete BEFORE DELETE ON goal_movements
    BEGIN SELECT RAISE(ABORT, 'goal movements are immutable'); END;
CREATE TRIGGER goal_movements_no_update BEFORE UPDATE ON goal_movements
    BEGIN SELECT RAISE(ABORT, 'goal movements are immutable'); END;
CREATE TRIGGER journal_entries_no_delete BEFORE DELETE ON journal_entries
    BEGIN SELECT RAISE(ABORT, 'posted journal entries cannot be deleted; post a reversal instead'); END;
CREATE TRIGGER journal_entries_no_update BEFORE UPDATE ON journal_entries
    BEGIN SELECT RAISE(ABORT, 'posted journal entries are immutable; post a reversal instead'); END;
CREATE TRIGGER journal_lines_no_delete BEFORE DELETE ON journal_lines
    BEGIN SELECT RAISE(ABORT, 'posted journal lines cannot be deleted'); END;
CREATE TRIGGER journal_lines_no_update BEFORE UPDATE ON journal_lines
    BEGIN SELECT RAISE(ABORT, 'posted journal lines are immutable'); END;
PRAGMA user_version=1;
COMMIT;
