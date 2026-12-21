# Changelog

All notable changes to MIDAS. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions are pre-1.0 milestones; 1.0.0 requires owner review.

## [1.0.0-rc.1] — 2026-12-22 — release candidate (owner review before 1.0.0)

Refinement of the approved v0.9 identity — no redesign. Schema migrates v1 → v2 additively (existing history untouched; verified against genuine v0.9.0 databases and backups).

### Added
- **Living city:** lighting model with Night (classic default), Day, Local time and Cinematic cycle; rain; sky traffic, twinkles and shooting stars; up to four ambient residents clearly marked as scenery. Preferences are saved per space (`GET/PUT /api/city`).
- **Courier personalities:** named personas, distinct cargo per courier type, waiting / failure / arrival animations, and celebrations derived only from persisted events (pennant, blossoms, ✓, report, orbit, crates, sealed vault). The courier inspector shows status, route, event, journal link and earlier recorded deliveries.
- **Observation mode** (`O`, `Esc`) and **privacy mode** (`P`), keyboard-shortcut help (`?`), `/` to search the ledger. A **Go to…** building selector and independently collapsible city panels; the dispatch panel folds while the inspector is open.
- **Savings Garden themes** (`goals.theme`): protective oak, lantern tree, crystal plant, little house, blossom tree; clickable plots with a goal inspector; over-earmark warnings (`earmarkHealth`).
- **Refund** operation (reduces category spending; never income), **transaction templates** (pre-fill only), **duplicate as new draft**, recent account/category suggestions, ledger quick date ranges, a welcome checklist for empty spaces.
- **Static showcase** (`npm run build:showcase`, `preview:showcase`, `test:showcase`): backend-free fictional Aurelia under a GitHub Pages subpath, with a manual, confirmation-gated Pages workflow (not run).
- **Security:** signed-in sessions list with sign-out of others; passphrase-encrypted backups (scrypt + AES-256-GCM) in Settings and the CLI; owner-only file permissions (0700 dirs, 0600 databases, umask 077); per-space MCP access switch (showcase open, personal spaces refused until enabled); `space_info` MCP tool; `backup.created` events.
- **AI Council:** distinct portraits per controller, dated verification status (Live-tested / Configured only / Connection verified), privacy rows.
- Tests: independent financial audit (19), v0.9.0 migration and hostile-backup suite (15), security (23), encrypted backups (6), MCP access (4), celebrations (6), v1 browser features (5); Firefox E2E job in CI; showcase suite (14).

### Fixed
- Refunds were recorded as income (inflating income and overstating category spending).
- Forecasts ignored regular non-income/expense cash movements (SIP transfers, loan principal), overstating projected liquid balance; averages were diluted for spaces with short history.
- Very large sums could crash SQLite aggregation; amounts are now capped at 10^14 minor units per amount (`amount_too_large`).
- Over-earmarked goals after later spending were invisible.
- Backups containing `__proto__`/`constructor`/`prototype` keys are rejected.
- Recurring "due" lists now use each schedule's own time zone.
- Mobile city zoom regression (phones showed only ~195 world px).

### Changed
- City rendering caches the composed sky; per-frame cost and idle main-thread time are lower than v0.9 despite the new atmosphere.
- Plaintext export and backup downloads carry an explicit unencrypted-data warning.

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
