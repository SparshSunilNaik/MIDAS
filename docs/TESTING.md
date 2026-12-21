# Testing

Current status (run locally on 2026-12-22): **165 unit/integration tests in 15 files pass** (`npx vitest run`), and **16 Playwright end-to-end tests pass** (`npx playwright test`). CI runs the same suites (see [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md#ci)).

All tests use synthetic data and temporary databases. None of them read or write `~/.midas`.

## Unit and integration suites (Vitest)

| File | Tests | Covers |
|---|---|---|
| `tests/unit/money.test.ts` | 16 | parsing with Indian grouping, currency exponents (JPY 0, KWD 3), rejection of excess precision and junk, overflow, half-even/half-up/floor rounding, basis points, exact allocation, decimal quantities, holding valuation |
| `tests/unit/ledger.test.ts` | 24 | draft validation (unbalanced, zero/fractional lines, unknown/archived accounts, currency mix, bad dates), operation → journal lines, repayment interest split, liability opening balances, reversal mirroring, leap years, event → courier routes |
| `tests/unit/ledger.property.test.ts` | 1 (60 runs) | **property-based** (fast-check): random sequences of income/expense/transfer/reversal (including invalid amounts) keep debits = credits, leave no trace when rejected, and match an independent hand-maintained balance model |
| `tests/unit/csv.test.ts` | 17 | CSV parsing limits, binary rejection, Indian and comma-decimal amounts, debit/credit columns, date formats, sign conventions, **formula-injection escaping** (`=HYPERLINK`, `+cmd`, `-2+3`, `@SUM`), malformed rows, safe file names |
| `tests/unit/forecast.test.ts` | 15 | 12-month baseline, rent +15%, stacked changes, shocks, annual growth steps, recurring windows, loan amortisation with hand-checked interest, sensitivity, band width, savings and emergency-fund timing, spec validation |
| `tests/unit/portfolio.test.ts` | 5 | average-cost realized gains with fees, half-even cost removal, overselling, unpriced holdings, allocation summing to 10 000 bp |
| `tests/unit/ai-ollama.test.ts` | 9 | Ollama adapter with **mocked fetch**: request shape, invalid JSON → `invalid_output`, timeout, cancellation, missing model, non-loopback refusal, prompt-injection containment, grounding |
| `tests/integration/ledger-service.test.ts` | 11 | exact balances after mixed operations, atomic failure (no entry, no event), one event per posting, **immutability triggers**, reversal rules, idempotent retries, key conflicts, failed requests not burning keys, **concurrent submissions from 4 worker threads posting exactly once**, 60 concurrent unkeyed writes, filters/search/pagination, reconciliation |
| `tests/integration/planning.test.ts` | 11 | cash flow excluding transfers and netting reversals, snapshot and net-worth series, budget thresholds and alerts, rollover with overspend, earmark limits, idempotent goal moves, month-end-clamped recurrence, post-once settlement, opt-in auto-post |
| `tests/integration/import-export.test.ts` | 13 | preview → commit → exact balances, re-import posts 0, repeated commit with the same key posts once, rollback, currency-mismatch rows, CSV/JSON exports |
| `tests/integration/backup.test.ts` | 7 | backup → restore into a scratch path with identical balances and integrity, tampered checksum, unbalanced entry, unknown column, refusal to overwrite |
| `tests/integration/scenarios-portfolio.test.ts` | 9 | baseline averages and standard deviation, scenario runs leave the ledger unchanged and emit `scenario.run`, scenario CRUD and audit, CSV injection safety, holdings create no entries |
| `tests/integration/ai-tools.test.ts` | 14 | exact tool outputs, proposal approve/reject/double-decide, failed approval writes nothing, re-categorisation = reversal + corrected entry |
| `tests/integration/ai-council.test.ts` | 9 | analyst reports cite tool evidence, insufficient evidence on an empty space, honest stages, `ai.report` events, Ollama runs with a mocked client |
| `tests/integration/mcp.test.ts` | 3 | spawns `node src/mcp/main.ts` with a temporary data dir via the MCP SDK client: tool list with read-only hints, `get_snapshot`, `propose_transaction` → pending proposal with the ledger unchanged |

**Independent expected values.** Financial assertions use hand-computed numbers written in the test (for example `50,000 + 85,000 − 1,234.56 − 2,000 = 1,31,765.44`), not values recomputed with the code under test.

Run a subset:

```bash
npm run test:invariants                  # property test + ledger service
npx vitest run tests/unit/money.test.ts  # one file
```

## End-to-end suite (Playwright)

Browsers: Chromium (default, also in CI) and WebKit — run `MIDAS_E2E_BROWSER=webkit npx playwright test` (PowerShell: `$env:MIDAS_E2E_BROWSER="webkit"; npx playwright test`). Local result 2026-12-22: 16/16 in Chromium (≈32 s) and 16/16 in WebKit (≈2.7 min). Firefox (`MIDAS_E2E_BROWSER=firefox`) is wired up but **Blocked** on the macOS 27.2 build host: the Playwright Firefox build exits with "Could not find profile folder" before any test runs.

### Suite contents

`tests/e2e/midas.spec.ts` runs serially against `scripts/e2e-server.ts`, which **wipes `tests/e2e/.tmp/data`** and starts MIDAS on port 4810 with a fixed setup code.

| # | Scenario |
|---|---|
| 1 | First run: wrong setup code rejected, profile created, showcase city with "fictional data" badge, integrity ok |
| 2 | Security: missing CSRF → 403, foreign Host → 421, no cookie → 401 |
| 3 | Create a personal space; create accounts with an opening balance |
| 4 | Record income, expense and transfer through the composer; exact balances; transfers are not spending |
| 5 | Courier **waits** while the API is slowed, then delivers; a simulated server rejection shows the failed courier and "Not recorded", and the entry count is unchanged |
| 6 | Double-click posts once; a retried request with the same key returns `replayed` |
| 7 | Open an entry from the ledger (balanced lines), replay its courier (no new entry), reverse it (balance back to zero) |
| 8 | Budget creation; goal creation, earmark, and over-earmark rejection |
| 9 | Run, save and compare scenarios; ledger unchanged |
| 10 | Import a synthetic CSV, detect duplicates on re-import, roll back |
| 11 | Journal CSV export (no formula-leading cells), backup download, restore into a scratch space, tampered backup rejected |
| 12 | AI Council analyst report; Ollama refused without consent; Claude Code/Codex/OpenCode report `directExecution: false` |
| 13 | Navigate every page while authenticated, hard refresh, reload never reposts |
| 14 | Reduced motion: delivery marker without walking |
| 15 | Mobile viewport (390 × 844): mobile navigation, figures visible, no horizontal overflow, composer opens |

### Accessibility scan

`tests/e2e/z-accessibility.spec.ts` runs axe-core (WCAG 2 A/AA rule sets) on all ten pages of the signed-in app and fails on any *serious* or *critical* violation. It found and drove fixes for: table-header contrast (tertiary text raised to `#8592aa`, ≥ 4.5:1 on every surface), an `aria-expanded` on a table row (portfolio), and an unfocusable scrollable command block (AI Council). It runs after `midas.spec.ts` (file order) and reuses that profile. Moderate/minor findings and manual screen-reader testing are not covered.

### Restart durability

`ledger-service.test.ts → restart durability` closes and reopens a space database and verifies that entries, domain events and idempotency keys persist, so a retry after a crash or restart replays instead of reposting.

## Live vs simulated

| Capability | Status |
|---|---|
| Ledger, planning, import/export, backup, forecasts, portfolio, MCP stdio server | Automatically tested |
| Browser workflows in Chromium | Automatically tested (E2E) |
| Firefox / Safari (WebKit) | Not automated; the Playwright project list contains Chromium only |
| Ollama adapter | Simulated in unit tests; **Live-tested** once during the build: synthetic showcase `budget_review` with Ollama 0.40.25 and `qwen3:4b` (model call 25.1 s, 547 tokens, schema-valid, all checked numbers grounded; see [AI_INTEGRATIONS.md](AI_INTEGRATIONS.md#what-was-tested-and-how)) |
| OpenCode MCP connection | Live-tested without a model run (`opencode mcp list` → connected) |
| Claude Code / Codex | Configured only; no model sessions were run |
| Visual quality | Inspected manually from screenshots (`scripts/screenshots.ts`) at desktop and mobile sizes; not pixel-diffed |

## Adding tests

- Use `tempSpace()` and `basicChart()` from `tests/helpers/space.ts`.
- Assert exact minor-unit integers and compute expectations by hand.
- For browser tests, add `data-testid` attributes and keep the suite serial; it shares one isolated server.
