# Handover

Everything a new engineer or a fresh Claude Code session needs to continue MIDAS. Read this first, then [ARCHITECTURE.md](ARCHITECTURE.md) and [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md).

## 30-second orientation

- **What:** local-first personal finance app. Double-entry ledger in SQLite plus a pixel-art city UI plus optional AI (deterministic analyst, local Ollama, MCP for coding agents).
- **Run:** `npm install && npm start` → open the printed setup URL (http://127.0.0.1:4777).
- **Verify:** `npm run check && npm run test:e2e && npm run audit:repo`.
- **Data:** `~/.midas` (override with `MIDAS_DATA_DIR`). Never commit data.
- **Golden rules:**
  - Integer minor units; never mutate posted ledger data.
  - The UI never claims success before the API commits.
  - Synthetic data only in the repo.

## Repository map

| Path | Purpose |
|---|---|
| `package.json` | scripts and pinned dependencies (exact versions) |
| `tsconfig.json`, `web/tsconfig.json` | type-check configs (`erasableSyntaxOnly`, `.ts` imports) |
| `biome.json` | lint and format rules (some a11y rules deliberately off; see ADR-14) |
| `vitest.config.ts`, `playwright.config.ts` | test runners |
| `.github/workflows/ci.yml` | CI (Linux full pipeline; Windows/macOS/Node 22 unit + build) |
| `.mcp.json`, `.claude/commands/`, `opencode.json`, `.opencode/agent/midas.md`, `.codex/config.toml` | project-level AI controller configs |
| **src/core/** | pure domain logic, shared with the web app |
| `money.ts` | minor units, currencies, parsing, formatting, rounding, decimal quantities |
| `ledger.ts` | account and entry types, validation, operations → drafts, reversal drafts |
| `dates.ts`, `ids.ts` | calendar maths (month clamping, time-zone today), ULID ids, tokens |
| `csv.ts` | CSV parsing limits, mapping schema, amount and date parsing, fingerprints, escaping |
| `forecast.ts` | scenario spec schema, projection engine, formulas, comparisons |
| `portfolio.ts` | average-cost trade replay, valuation, allocation |
| `city.ts` | districts, agents, event types, `districtForAccount`, `journeyForEvent` |
| **src/db/** | persistence and services |
| `sqlite.ts` | open DB with pragmas, `tx()` (IMMEDIATE + savepoints), query helpers |
| `schema.ts` | migrations and immutability triggers |
| `space.ts` | `Space`: accounts, `post`, reversals, idempotency, events, audit, queries, balances, reconciliation, integrity |
| `index.ts` | `openSpace()` (installs the budget-alert hook) |
| `analytics.ts` | cash flow, category totals, snapshot, net-worth series, averages, unusual transactions |
| `planning.ts` | budgets, goals (earmarks), recurring schedules |
| `imports.ts`, `exports.ts`, `backup.ts` | CSV import pipeline, exports, backup and restore |
| `scenarios.ts`, `portfolio.ts` | scenario baseline, CRUD and runs; holdings service |
| `showcase.ts` | deterministic fictional showcase and starter chart of accounts |
| **src/server/** | HTTP |
| `main.ts` | entrypoint: env, loopback guard, setup code, auto-post timer |
| `app.ts` | Hono app: security middleware, auth, spaces, static serving |
| `system.ts` | `system.db`: profile, sessions, spaces registry, settings |
| `http.ts` | error mapping, Zod helpers, idempotency header, rate limiter |
| `routes-finance.ts` | overview, accounts, operations, entries, events, reports, budgets, goals, recurring, reconciliation |
| `routes-extra.ts`, `routes-data.ts`, `routes-ai.ts` | scenarios/portfolio; import/export/backup; AI |
| **src/ai/** | `tools.ts` (17 tools), `analyst.ts`, `ollama.ts`, `proposals.ts`, `council.ts`, `providers.ts`, `report.ts`; see [AI_INTEGRATIONS.md](AI_INTEGRATIONS.md) |
| **src/mcp/main.ts** | stdio MCP server (`MIDAS_DATA_DIR`, `MIDAS_SPACE`) |
| **web/** | `vite.config.ts`, `index.html`, `public/favicon.svg` |
| `web/src/App.tsx` | auth gate, shell, navigation, event poller, error boundary, composer modal |
| `web/src/lib/` | `api.ts` (CSRF, idempotency, retry), `store.ts`, `router.tsx`, `useApi.ts`, `format.ts`, `types.ts` |
| `web/src/components/` | `Composer.tsx` (truthful courier flow), `EntryDrawer.tsx`, `Charts.tsx`, `Money.tsx`, `Toasts.tsx` |
| `web/src/city/` | `engine.ts` (renderer, camera, agents, input), `world.ts` (buildings and backdrop), `sprites.ts` (agent art), `state.ts` (data → visuals), `bus.ts` (UI ↔ engine), `CityView.tsx`, `council-art.ts` |
| `web/src/pages/` | one file per page (City, Ledger, Budgets, Goals + recurring, Forecasts, Portfolio, Council, Reports, Import, Settings, Auth) |
| `web/src/styles/` | `app.css` (design tokens and system), plus page CSS for forecasts, portfolio, council |
| **tests/** | `unit/`, `integration/`, `e2e/midas.spec.ts`, `helpers/`, `fixtures/synthetic-bank.csv` |
| **scripts/** | `start.ts`, `dev.ts`, `e2e-server.ts`, `screenshots.ts`, `benchmark.ts`, `audit-repo.ts` |
| **docs/** | this documentation |

## Conventions

- **Erasable TypeScript only:** no `enum`, parameter properties or namespaces; relative imports end in `.ts`. Node runs sources directly.
- **Money:** integer minor units; `parseAmount` for user input; BigInt with an explicit rounding mode for ratios. No floats for amounts.
- **Domain first:** put rules in `src/core` / `src/db` with tests; keep routes thin.
- **Ledger immutability:** all writes go through `Space.post` / `postOperation`; corrections are reversals.
- **Events:** emitted inside the posting transaction; the city only animates persisted events or labelled replays.
- **Truthful UI:** success messages only after API success; label anything hypothetical, demo or replayed.
- **Fork-friendly ownership:** features live in separate files (one route file per area, one page per route, one CSS file per heavy page), which made parallel work by multiple agents safe. Keep it that way.
- **Synthetic data only** in tests, fixtures, screenshots and docs.

## Where to add things

| Feature | Start here |
|---|---|
| New operation type | `src/core/ledger.ts` → `routes-finance.ts` → `Composer.tsx` |
| New report | `src/db/analytics.ts` → route → `ReportsPage.tsx` |
| New building or agent | `web/src/city/world.ts` / `sprites.ts`, plus `src/core/city.ts` mapping |
| New AI tool | `src/ai/tools.ts` (automatically exposed via MCP and the catalogue) |
| New currency | `CURRENCIES` in `src/core/money.ts` (+ tests) |
| New import format | `ImportMappingSchema` in `src/core/csv.ts` |

## Capability status

| Capability | Status |
|---|---|
| Double-entry ledger, exact money, reversals, immutability | Implemented · Automatically tested |
| Idempotency (retries, double-click, concurrency) | Implemented · Automatically tested |
| Accounts, opening balances, income/expense/transfer/borrow/repay, general journal | Implemented · Automatically tested (E2E covers income, expense, transfer) |
| Audit log, domain events, integrity check | Implemented · Automatically tested |
| Reconciliation | Implemented · Automatically tested (service level); UI manually inspected |
| Budgets with rollover and alerts | Implemented · Automatically tested |
| Savings goals (earmarks) | Implemented · Automatically tested |
| Recurring schedules, opt-in auto-post | Implemented · Automatically tested (service level) |
| Cash flow, net worth, category and unusual reports | Implemented · Automatically tested |
| CSV import, duplicates, rollback | Implemented · Automatically tested |
| CSV/JSON exports, formula-injection safety | Implemented · Automatically tested |
| Backup and restore into a new space | Implemented · Automatically tested |
| Forecasts and scenario comparison | Implemented · Automatically tested |
| Manual portfolio tracking | Implemented · Automatically tested |
| Pixel city, couriers, replay, reduced motion | Implemented · Automatically tested (E2E) · visually inspected |
| Mobile layout | Implemented · Automatically tested (390 px E2E) · visually inspected |
| Local auth, sessions, CSRF, host/origin checks | Implemented · Automatically tested |
| Deterministic MIDAS Analyst and proposals | Implemented · Automatically tested |
| Ollama adapter | Implemented · Simulated (unit) · Live-tested once (`qwen3:4b`) |
| MCP stdio server | Implemented · Automatically tested |
| OpenCode integration | Configured · Live-tested (connection only, no model) |
| Claude Code integration | Configured (project `.mcp.json` + slash commands); not live-tested |
| Codex integration | Configured (`.codex/config.toml`, trusted projects) and documented; not live-tested |
| Direct browser execution of Claude Code / Codex / OpenCode | **Blocked** by billing-safety policy (ADR-12) |
| Firefox / Safari automated tests | Deferred (Chromium only) |
| Static read-only showcase build (no backend) | **Deferred** |
| Multi-user / internet hosting | **Deferred** (not secure for that use) |
| FX / multi-currency valuation | **Deferred** (other currencies are reported separately) |
| Live market data | **Deferred** by design (manual prices only) |
| Encrypted-at-rest databases | **Deferred** |

## Known limitations and loose ends

- See [SECURITY.md](SECURITY.md#known-limitations): single-user local only, no encryption at rest, no 2FA, no passphrase recovery, in-memory rate limits.
- After a lost passphrase, resetting `system.db` leaves personal space files unregistered (no re-attach UI).
- `src/cli/main.ts` provides `npm run midas -- spaces | verify [space] | balances [space] | backup [space] [--out file]` (read-only except writing the backup file you name). Re-attaching orphaned space files is not implemented.
- The bounded city queue drops the oldest non-pending journeys after 40. Nothing financial is lost; only those animations are skipped.
- Visual quality is checked by screenshots and manual review, not automated visual diffs.

## Suggested next phase

1. Extend the CLI (`src/cli/main.ts`) with restore and re-attaching orphaned space files.
2. Playwright projects for Firefox and WebKit; a visual-regression baseline from `scripts/screenshots.ts`.
3. Optional encryption at rest (e.g. an encrypted backup format first).
4. A static read-only showcase build for sharing without a backend.
5. Multi-currency valuation with explicit, user-entered exchange rates and an audit trail.
6. Richer recurring options (end dates in the UI, intervals > 1 in the form).

## Owner-only acceptance steps

1. Start MIDAS yourself, complete setup, and review the showcase and every page.
2. Create a personal space and exercise record, reverse, import, backup and restore.
3. **License:** none exists; decide whether to add one.
4. **Claude Code:** approve the project MCP server when prompted (`.mcp.json`). **Codex:** trust the project to load `.codex/config.toml`. **OpenCode:** pick a provider you are happy to pay for, or Ollama.
5. Decide on any hosting (the recommendation is local only) and add a security contact before wider sharing.
6. Approve or reject a 1.0.0 release; no 1.0 tag has been created.
