# The ledger

MIDAS implements real double-entry bookkeeping. Entries record what *you* tell MIDAS happened; creating an entry never moves money at any bank.

## Money representation

| Rule | Implementation (`src/core/money.ts`) |
|---|---|
| Amounts are integers of minor units | `assertMinor` requires `Number.isSafeInteger`; `addMinor`/`sumMinor` throw `Monetary overflow` instead of losing precision |
| Currency precision is explicit | `CURRENCIES`: INR, USD, EUR, GBP, SGD, AED, CHF, AUD, CAD (2), JPY (0), KWD, BHD (3) |
| Parsing never rounds | `parseAmount("1,23,456.78","INR") = 12345678`; `"1.234"` in INR is rejected; trailing zeros beyond precision are accepted |
| Explicit rounding | `divRound` (BigInt) with `half-even` (default), `half-up`, `floor`, `ceil`, `trunc`; `applyBasisPoints`, `mulRatio`, `allocateEvenly` (largest remainder, sums exactly) |
| Formatting | Indian grouping for INR (`₹1,23,456.78`), western grouping elsewhere; minus sign `−`; abbreviations (L/Cr, K/M/B) are display-only |
| Quantities and unit prices | Decimal strings scaled to 8 places as BigInt (`parseDecimal`, `holdingValue` rounds half-even once) |

## Accounts

Types: `asset`, `liability`, `equity`, `income`, `expense`. Subtypes refine UX and city mapping (e.g. `bank`, `cash`, `wallet`, `savings`, `investment`, `credit_card`, `loan`, `category`). Income and expense accounts are the **categories**. Names are unique per type. System accounts (e.g. *Opening Balances* equity) cannot be archived; archived accounts cannot receive new postings.

Natural balance: assets and expenses are debit-normal; liabilities, equity and income are credit-normal (`naturalBalance`).

## Journal entries

- A line amount is signed: **positive = debit, negative = credit**.
- An entry is valid only if (`validateDraft`): the date is a real calendar date (1900–2200); the description has 1–200 characters; the currency is supported; it has 2–100 lines; every line is a non-zero safe integer; every account exists, is not archived and uses the entry's currency; and the lines sum to exactly zero.
- **Single currency per entry.** Cross-currency entries are rejected with `currency_mismatch`. Accounts in other currencies are allowed, and their balances are reported separately. There is no FX conversion and no silent rate inference.

### High-level operations → journal drafts (`operationToDraft`)

| Operation | Debit | Credit |
|---|---|---|
| Income | receiving asset (or liability) | income category |
| Expense | expense category | paying asset or liability (e.g. credit card) |
| Transfer | destination asset/liability | source asset/liability |
| Borrow | receiving asset | liability |
| Repayment | liability (principal) + interest expense category (optional split) | paying asset |
| Opening balance | asset (or equity for liabilities) | Opening Balances equity (or the liability) |
| General journal | any balanced set of lines (UI: Ledger → Journal entry) | |

A transfer touches only asset/liability accounts, so it can **never** count as income or spending.

## Posting (`Space.post` in `src/db/space.ts`)

All of the following runs in one `BEGIN IMMEDIATE` transaction; any throw rolls everything back:

1. Idempotency lookup (see below).
2. Validation; reversal checks (target exists, not already reversed, not itself a reversal).
3. Insert entry (sequential `seq`, `created_at`, `posted_at`, user `date`, `source`, provenance fields) and lines.
4. Re-sum the *persisted* lines and require 0 (defence in depth).
5. Emit a domain event (`entry.posted`, `entry.reversed`, `recurring.posted`), except for bulk imports.
6. Append an audit record.

After commit, advisory hooks run (budget alerts). A hook failure can never undo a committed posting.

## Immutability and corrections

Database triggers (`src/db/schema.ts`) abort any `UPDATE`/`DELETE` on `journal_entries`, `journal_lines`, `goal_movements` and `audit_log`. To correct a mistake, **reverse** it: `reversalDraft` negates every line, links `reverses_id`, and keeps both entries in the audit trail. An entry can be reversed once; a reversal cannot be reversed (post a new entry instead).

## Idempotency

- Clients send `Idempotency-Key` (8–128 safe characters). The UI generates one per attempt and reuses it on retries.
- The key is stored with a scope and the SHA-256 of the canonical request in the same transaction as the effect.
- A retry with the same key and payload returns the stored result (`replayed: true`, HTTP 200 instead of 201).
- The same key with a different payload is rejected (`idempotency_conflict`, 409).
- A request that fails does not consume its key.
- Recurring occurrences use `recurring:<id>:<date>`, imports use `import:<account>:<ext|fp>:…`, and AI approvals use `proposal:<id>`.

Concurrency: SQLite write locks plus the unique key mean concurrent submissions from separate connections post exactly once. This is tested with four worker threads sharing one key.

## Audit trail and provenance

Each entry stores: ID, sequence, creation/posting timestamps, transaction date, source (`manual`, `import`, `recurring`, `ai_proposal`, `showcase`, `restore`), description, payee, memo, currency, gross amount, reversal links, import batch and row number, recurring rule, AI proposal ID, and idempotency key. The append-only `audit_log` records the actor (`user`, `import`, `recurring`, `ai-approved`, `system`, `showcase`, `mcp`), the action and a JSON details field for every mutation, including account changes, budgets, goals, reconciliation, settings and backups.

## Reconciliation

Line status (`uncleared` → `cleared` → `reconciled`, with an optional statement date) is stored in `line_reconciliation`, not on the line itself. `reconciliationSummary` reports reconciled, cleared and uncleared natural-sign totals. The UI (Ledger → account → Reconcile) compares a statement balance with the cleared + reconciled total.

## Integrity checks (`verifyIntegrity`)

The check reports any entry that is unbalanced or has fewer than two lines, any gross-amount mismatch, any entry that mixes currencies, and any currency whose ledger does not sum to zero. It is shown in Settings and the City overview, used by restore validation, and asserted by the property-based tests.
