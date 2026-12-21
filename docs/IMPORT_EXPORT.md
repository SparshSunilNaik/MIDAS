# Import, export, backup and restore

## CSV import

Import posts bank-statement rows into **one** asset or liability account. Every row goes through the same ledger validation as a manual entry.

### Generic CSV schema

The first row must be a header row; columns can have any names, which you map in the wizard (Ledger → Import CSV, or `/import`). Mapping fields (`ImportMappingSchema`, `src/core/csv.ts`):

| Field | Required | Meaning |
|---|---|---|
| `date` | yes | Transaction date column |
| `description` | yes | Description / narration |
| amount strategy | exactly one | **signed** `amount`; **split** `debit` (money out) + `credit` (money in); or **direction** `amount` + `direction {column, debitValues[], creditValues[]}` |
| `dateFormat` | default `YYYY-MM-DD` | also `DD/MM/YYYY`, `MM/DD/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY` |
| `amountSign` | default `positive_is_inflow` | or `positive_is_outflow` (signed strategy) |
| `decimalSeparator` | default `.` | or `,` |
| `currency` | optional | must equal the target account's currency; there is no conversion |
| `category` | optional | matched by name to an income/expense category |
| `externalId` | optional | bank reference, used for duplicate detection |

Amount parsing understands `(1,234.00)`, trailing minus, currency symbols, Indian grouping and comma decimals, and never rounds.

**Category resolution, in order:** your contains→category rules; the category column; the default income or expense category for the row's direction. A rule may point at an asset or liability account, in which case the row becomes a **transfer** (e.g. a credit-card payment) and does not count as spending.

Example (synthetic, see `tests/fixtures/synthetic-bank.csv`):

```csv
Date,Description,Debit,Credit,Currency,Reference
01/03/2026,Orbit Payroll Co — March salary,,"85,000.00",INR,SYN-1001
02/03/2026,Nimbus Grocers,"2,450.50",,INR,SYN-1002
```

### Workflow

1. **Inspect** (`POST /api/imports/inspect`): headers, sample rows, structural row errors, and a guessed mapping including the date format.
2. **Preview** (`POST /api/imports/preview`, read-only): each row is `ready`, `duplicate` (with a reason) or `error` (with a message), with counts, inflow/outflow totals and the file's SHA-256. It also flags a file that was imported before.
3. **Commit** (`POST /api/imports/commit` with `confirm: true` and an `Idempotency-Key`):
   - The server **re-runs the preview** and never trusts rows from the client.
   - Ready rows are posted in **one transaction**: all or nothing.
   - Each row uses an idempotency key derived from the account and its external ID or fingerprint.
   - An `import_rows` record is kept for every row, and a single `import.committed` event is emitted.
4. **Roll back** (`POST /api/imports/:id/rollback`): posts reversals for every entry in the batch and marks it `rolled_back`. Nothing is deleted.

### Duplicate detection

A row is treated as a duplicate when:
- its external ID was already imported for this account,
- its external ID repeats within the file,
- its fingerprint (account, date, signed amount, normalised description, occurrence index) was already imported, or
- an existing ledger entry on the account has the same date and signed amount and a similar description.

Two genuinely identical rows in one file are both kept, because the occurrence index differs. Re-importing the same file posts nothing.

### Limits and safety

At most 2 MB, 20 000 rows, 60 columns and 2 000 characters per cell. NUL bytes or mostly-control-character files are rejected as binary, duplicate headers are rejected, and malformed rows become error rows instead of crashing. Cells are plain text: no formulas, macros or code are ever evaluated. The browser also rejects files over 2 MB before upload.

## Exports

| Endpoint | Content |
|---|---|
| `GET /api/export/journal.csv?from&to` | One row per journal line: `entry_id, seq, date, description, payee, memo, kind, source, line_no, account_id, account, account_type, debit, credit, currency, reconciliation, reverses_entry, reversed_by_entry, import_batch, posted_at` |
| `GET /api/export/accounts.csv?asOf` | Accounts with balances |
| `GET /api/export/journal.json?from&to` | Entries with lines as JSON |
| `GET /api/scenarios/:id/export.csv` | A scenario's monthly projection |

Amounts are exact decimal strings. Text cells beginning with `=`, `+`, `-`, `@`, TAB or CR are prefixed with `'` so spreadsheets cannot execute them. File names start with `midas-export-`, a pattern that `.gitignore` excludes.

## Backup and restore

- **Backup** (`GET /api/backup`, or Settings → Backup & restore):
  - A JSON document `{format: "midas-backup", version: 1, schemaVersion, createdAt, baseCurrency, tables, checksum}` covering every table of the active space except idempotency keys.
  - The checksum is SHA-256 over the canonical JSON of `tables`.
  - It contains your financial records; store it privately.
- **Validate** (`POST /api/backup/validate`):
  - format and version, schema version not newer than the app, checksum, size limits (50 MB / 500 000 lines)
  - known tables and columns only (whitelist from a freshly migrated schema), primitive values, unique IDs
  - lines reference existing entries and accounts, entries balance and have ≥ 2 lines, gross amounts match, currencies are consistent, reversal targets exist
- **Restore** (`POST /api/backup/restore`) always creates a **new space**:
  - It refuses to write to an existing file and inserts whitelisted columns in one transaction.
  - It then re-runs integrity checks and the foreign-key check, and compares every account balance with sums computed independently from the backup.
  - On any failure the partial file is deleted and nothing else changes. Existing spaces are never overwritten.
