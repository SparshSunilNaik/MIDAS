# Changelog

All notable changes to MIDAS. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions are pre-1.0 milestones; 1.0.0 requires owner review.

## [0.9.0] — 2026-12-22 — release candidate

Release-candidate hardening. See [docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md) for what is done and what is open. Milestones 0.3–0.7 were built continuously in the same session and are recorded here for history; only `v0.1.0` and `v0.9.0` are tagged.

### Added
- Automated accessibility scan (axe-core, WCAG 2 A/AA) of all ten pages in the Playwright suite; fixes for contrast, a misplaced `aria-expanded` and an unfocusable scroll region.
- Restart-durability test: entries, events and idempotency keys survive a restart, so a post-restart retry replays instead of reposting.
- `npm run midas -- spaces | verify | balances | backup` CLI companion.
- README media regenerated from the synthetic showcase by `scripts/capture-readme.ts`.
- Performance harness `scripts/benchmark.ts` with measured results in `docs/PERFORMANCE.md`.
- GitHub Actions CI: a Linux pipeline (audit, typecheck, lint, tests, build, Playwright E2E) plus Windows, macOS and Node 22 unit + build jobs.
- Public-repository audit (`npm run audit:repo`).
- `npm start` builds automatically; `npm run dev` runs the API and Vite together.
- Documentation set under `docs/`, plus `THIRD_PARTY_NOTICES.md`.

### Changed
- The city canvas renders at CSS resolution, idles at about 8 fps, and updates DOM overlays only on change. Idle main-thread time halved in measurements.
- Mobile city layout: the HUD sits above the skyline; building labels are hidden on narrow screens.
- Unusual-transaction detection ignores identical amounts that repeat 3 or more times (subscriptions, rent).

### Fixed
- Chart axes could produce fractional minor-unit ticks on empty datasets, which crashed the City page of a new space; a page-level error boundary was added as well.
- The entry drawer could briefly show the previously opened entry.

## [0.7.0] — financial intelligence

### Added
- Scenario planning and forecasts:
  - income growth, expense changes, shocks, recurring changes, debt amortisation, savings and emergency-fund targets
  - sensitivity and a heuristic uncertainty band
  - comparisons and CSV export
- Manual portfolio tracker: average cost, realized/unrealized gains, allocation, valuation history, manual prices only.
- Net-worth series and reports page.
- AI layer:
  - 17 bounded deterministic tools and the deterministic MIDAS Analyst
  - Ollama adapter (loopback only, opt-in, schema-validated, grounding-checked)
  - proposals with an owner-approval workflow
  - controller status for Claude Code, Codex and OpenCode
- MCP stdio server; project configs `.mcp.json`, `.claude/commands/midas-*.md`, `opencode.json` + `.opencode/agent/midas.md`, `.codex/config.toml`.
- AI Council page: controller portraits, task runner with honest stages, report viewer, proposals inbox, MCP instructions.

## [0.5.0] — everyday finance

### Added
- Budgets with rollover, 80% / over alerts and formulas shown in the UI.
- Savings goals as earmarks with growth stages.
- Recurring schedules with time zones, post/skip, and opt-in auto-post.
- CSV import wizard: mapping, preview, duplicate detection, one-transaction commit, rollback.
- Exports: journal CSV/JSON, accounts CSV; formula-injection-safe.
- Backup with checksum and validated restore into a new space.
- Reconciliation (cleared/reconciled status separate from immutable lines).
- Onboarding: setup code, owner profile, showcase, personal spaces with starter categories.
- Settings: spaces, backup/restore, preferences (reduced motion, high contrast, pause), passphrase change, integrity and audit log.

## [0.3.0] — living financial city

### Added
- Application shell, design system (Instrument Serif, Geist, Geist Mono), top navigation and mobile navigation.
- Canvas 2D pixel city: nine original buildings, six original agent types, parallax skyline, canal reflections, data-driven building visuals.
- Truthful courier flow: pending → confirm/fail, replays without reposting, event poller for external events.
- City/HUD composer, journal-entry drawer with audit trail and reversal, ledger page with filters, search, pagination and journal entries.
- Playwright end-to-end suite (15 scenarios).

## [0.1.0] — financial foundations

### Added
- Exact money arithmetic (integer minor units, currency exponents, half-even rounding, Indian grouping).
- Double-entry ledger on `node:sqlite`:
  - validation, atomic posting, immutability triggers, reversals
  - idempotency keys, domain events in the same transaction, append-only audit log, integrity checks
- Analytics (cash flow, snapshot, category totals) and the HTTP API with local single-user authentication.
- Deterministic synthetic showcase ("Aurelia", fictional persona "Ada Lumen").
- Unit, property-based and concurrency tests.
