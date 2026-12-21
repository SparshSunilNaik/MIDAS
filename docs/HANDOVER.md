# Handover

Everything a new engineer or a fresh Claude Code session needs to continue MIDAS. Read this first, then [ARCHITECTURE.md](ARCHITECTURE.md) and [DEVELOPER_GUIDE.md](DEVELOPER_GUIDE.md).

## 30-second orientation

- **What:** local-first personal finance app. Double-entry ledger in SQLite plus a pixel-art city UI plus optional AI (deterministic analyst, local Ollama, MCP for coding agents).
- **Run:** `npm install && npm start` → open the printed setup URL (http://127.0.0.1:4777).
- **Version:** 1.0.0-rc.1 (tag `v1.0.0-rc.1`). Final 1.0.0 awaits owner review — see [RELEASE_READINESS.md](RELEASE_READINESS.md).
- **Verify:** `npm run check && npm run test:e2e && npm run build:showcase && npm run test:showcase && npm run audit:repo` (add `MIDAS_E2E_BROWSER=webkit` for Safari's engine; Firefox runs in CI).
- **Share:** `npm run build:showcase && npm run preview:showcase` → fictional, backend-free Aurelia at http://127.0.0.1:4870/MIDAS/ ([SHOWCASE.md](SHOWCASE.md)).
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
| `.github/workflows/ci.yml` | CI (Linux full pipeline incl. showcase; Linux Firefox E2E; Windows/macOS/Node 22 unit + build) |
| `.github/workflows/pages.yml` | **manual-only** GitHub Pages deploy of the static showcase (typed confirmation; never run) |
| `web/showcase/`, `web/vite.showcase.config.ts`, `scripts/build-showcase-data.ts`, `scripts/serve-static.ts`, `playwright.showcase.config.ts`, `tests/showcase/` | static showcase target: in-browser demo ledger over generated synthetic data, relative asset paths for a Pages subpath |
| `web/src/city/personas.ts` | fictional courier and resident personas (decorative only) |
| `web/src/city/world.ts` → `skyAt`, `plot`, `gardenPlots` | v1.0 lighting keyframes, themed garden plots, plot hit areas |
| `src/db/templates.ts` | transaction templates (pre-fill only) |
| `tests/fixtures/v0.9.0/` | genuine v0.9.0 SQL dumps, backup and expected values for migration tests |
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

## Capability status (v1.0.0-rc.1)

| Capability | Status |
|---|---|
| Double-entry ledger, exact money, reversals, immutability, amount ceiling (10^14 minor units) | Implemented · Automatically tested (incl. independent audit) |
| Idempotency (retries, double-click, concurrency, restart) | Implemented · Automatically tested |
| Accounts, opening balances, income / expense / **refund** / transfer / borrow / repay, general journal | Implemented · Automatically tested (E2E covers income, expense, refund, transfer) |
| Templates, duplicate-as-draft, recent suggestions, ledger date presets | Implemented · Automatically tested (E2E) |
| Audit log, domain events, integrity check | Implemented · Automatically tested |
| Reconciliation | Implemented · Automatically tested (service level); UI manually inspected |
| Budgets with rollover and alerts | Implemented · Automatically tested |
| Savings goals (earmarks), over-earmark health, garden themes | Implemented · Automatically tested |
| Recurring schedules, per-schedule time zone, opt-in auto-post | Implemented · Automatically tested (incl. concurrent settles) |
| Cash flow, net worth, category and unusual reports | Implemented · Automatically tested |
| CSV import, duplicates, rollback | Implemented · Automatically tested |
| Exports with formula-injection safety and unencrypted-data warnings | Implemented · Automatically tested |
| Backup / restore into a new space; **encrypted backups** | Implemented · Automatically tested |
| v0.9.0 → v1 migration | Implemented · Automatically tested against genuine v0.9.0 fixtures |
| Forecasts (incl. other cash movements) and scenario comparison | Implemented · Automatically tested |
| Manual portfolio tracking | Implemented · Automatically tested |
| Pixel city, couriers, personas, celebrations, replay, reduced motion | Implemented · Automatically tested (E2E + mapping unit tests) · visually inspected |
| Lighting modes, rain, residents, per-space city preferences | Implemented · Automatically tested (E2E: persistence, residents create no events) · visually inspected |
| Observation mode, privacy mode, shortcuts | Implemented · Automatically tested (E2E) |
| Mobile layout | Implemented · Automatically tested (390 px) · visually inspected |
| Local auth, sessions list/revoke, CSRF, host/origin checks, file permissions | Implemented · Automatically tested |
| Deterministic MIDAS Analyst and proposals | Implemented · Automatically tested |
| Ollama adapter | Implemented · Simulated (unit) · **Live-tested** (`qwen3:4b`) |
| MCP stdio server, per-space access switch, `space_info` | Implemented · Automatically tested |
| OpenCode integration | Configured · **Connection verified**; live local-model run made 0 tool calls (limitation) |
| Claude Code integration | **Configured only** (project `.mcp.json` + slash commands recognised by the CLI) |
| Codex integration | **Configured only** (`.codex/config.toml` with tool allow-list; trusted projects) |
| Direct browser execution of Claude Code / Codex / OpenCode | **Blocked** by billing-safety policy (ADR-12) |
| Browser engines | Chromium + WebKit automatically tested locally; Firefox automatically tested on Linux CI; Firefox **Blocked** locally (macOS 27.2 launch failure) |
| Static read-only showcase | Implemented · Automatically tested (14 tests) · **deployment pending owner approval** |
| Multi-user / internet hosting | **Deferred** (not secure for that use) |
| FX / multi-currency valuation | **Deferred** (other currencies are reported separately) |
| Live market data | **Deferred** by design (manual prices only) |
| Encrypted-at-rest databases | **Deferred** (no SQLCipher in `node:sqlite`; OS disk encryption recommended) |

## Known limitations and loose ends

- See [SECURITY.md](SECURITY.md): single-user local only, no encryption at rest (encrypted backups exist), no 2FA, no passphrase recovery, in-memory rate limits.
- OpenCode may load MCP servers from the user's global OpenCode config, and logs that it ignores some agent fields; see [AI_INTEGRATIONS.md](AI_INTEGRATIONS.md).
- After a lost passphrase, resetting `system.db` leaves personal space files unregistered (no re-attach UI).
- `src/cli/main.ts` provides `npm run midas -- spaces | verify [space] | balances [space] | backup [space] [--out file]` (read-only except writing the backup file you name). Re-attaching orphaned space files is not implemented.
- The bounded city queue drops the oldest non-pending journeys after 40. Nothing financial is lost; only those animations are skipped.
- Visual quality is checked by screenshots and manual review, not automated visual diffs.

## Suggested next phase

1. A visual-regression baseline from `scripts/screenshots.ts` and a manual screen-reader pass.
2. Extend the CLI with restore and re-attaching orphaned space files.
3. Multi-currency valuation with explicit, user-entered exchange rates and an audit trail.
4. Encryption at rest via an audited SQLite build, if one becomes available for Node.
5. Richer recurring options in the UI (end dates, intervals > 1).
6. A live, owner-authorised Claude Code / Codex session to promote those integrations from "configured" to "live-tested".

## Owner-only acceptance steps

1. Start MIDAS yourself, complete setup, and review the showcase and every page.
2. Create a personal space and exercise record, reverse, import, backup and restore.
3. **License:** none exists; decide whether to add one.
4. **Claude Code:** approve the project MCP server when prompted (`.mcp.json`). **Codex:** trust the project to load `.codex/config.toml`. **OpenCode:** pick a provider you are happy to pay for, or Ollama.
5. Decide on any hosting (the recommendation is local only) and add a security contact before wider sharing.
6. Review the static showcase and, if happy, enable GitHub Pages and run the manual Pages workflow ([SHOWCASE.md](SHOWCASE.md)).
7. Approve or reject 1.0.0. Only `v1.0.0-rc.1` exists; no `v1.0.0` tag has been created.
