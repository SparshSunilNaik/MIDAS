# Release readiness — v0.9.0 release candidate

Assessment of the v0.9 acceptance criteria against the code and tests in this repository. **This is not a 1.0 release**; 1.0.0 requires owner review.

Legend: ✅ met with evidence · ⚠️ met with caveats · ❌ not met

## Financial integrity

| Criterion | Status | Evidence |
|---|---|---|
| Working double-entry ledger | ✅ | `src/core/ledger.ts`, `src/db/space.ts`; `tests/unit/ledger.test.ts`, `tests/integration/ledger-service.test.ts` |
| Exact money arithmetic | ✅ | `src/core/money.ts`; `tests/unit/money.test.ts`; property test `tests/unit/ledger.property.test.ts` |
| Audit and reversal support | ✅ | Immutability triggers in `src/db/schema.ts`; reversal tests; E2E #7 |
| Tested idempotency | ✅ | Retry, conflict and 4-worker concurrency tests; E2E #6 (double-click, retried key) |
| Safe import/export | ✅ | `tests/unit/csv.test.ts` (injection, limits), `tests/integration/import-export.test.ts`, E2E #10–11 |
| Working budgets and goals | ✅ | `tests/integration/planning.test.ts`, E2E #8 |
| Accurate cash-flow calculations | ✅ | Transfer exclusion and reversal netting tests; E2E #4 checks `monthExpense` |
| Validated forecast assumptions | ✅ | `tests/unit/forecast.test.ts` (hand-computed), assumptions and formulas returned with every result |

## Visual experience

| Criterion | Status | Evidence |
|---|---|---|
| Living pixel-art city with original art | ✅ | `web/src/city/*` |
| Multiple original courier agents | ✅ | 6 agent types in `sprites.ts` |
| Event-to-courier mapping | ✅ | `journeyForEvent`; unit tests in `ledger.test.ts` |
| Replayable journeys without reposting | ✅ | E2E #7 (replay leaves entry count unchanged) |
| City-to-ledger inspection | ✅ | Agent inspector → *Open journal entry*; activity list → entry drawer |
| Accessibility (automated) | ✅ | axe-core WCAG 2 A/AA scan of all ten pages: no serious/critical violations (`tests/e2e/z-accessibility.spec.ts`); keyboard-operable city overlay buttons, reduced motion, high contrast. Manual screen-reader pass not done ⚠️ |
| Responsive layout | ✅ | E2E #15 (390 px, no horizontal overflow); mobile screenshots inspected |
| Visual browser inspection | ⚠️ | Screenshots of every page inspected manually at desktop and mobile sizes; no automated visual-regression baseline |

## AI

| Criterion | Status | Evidence |
|---|---|---|
| Real Ollama adapter | ✅ | `src/ai/ollama.ts`; live test with `qwen3:4b` recorded in [AI_INTEGRATIONS.md](AI_INTEGRATIONS.md) |
| Project-level Claude Code integration | ⚠️ | `.mcp.json` and slash commands committed and recognised by `claude mcp get midas`; owner approval pending; no live model session |
| Project-level OpenCode integration | ⚠️ | `opencode.json` and agent; `opencode mcp list` connected; no live model session |
| Documented Codex integration | ⚠️ | `.codex/config.toml` (trusted projects only); documented `-c` override; no live model session |
| Bounded finance MCP tools | ✅ | `src/ai/tools.ts`; `tests/integration/mcp.test.ts` |
| Write proposals requiring approval | ✅ | `src/ai/proposals.ts`; `tests/integration/ai-tools.test.ts` |
| No unexpected paid inference | ✅ | No paid provider code paths; CLIs never launched (`directExecution: false`, E2E #12) |

## Engineering

| Criterion | Status | Evidence |
|---|---|---|
| Functional local server | ✅ | `npm start`; E2E runs the real server |
| Secure local sessions | ✅ | [SECURITY.md](SECURITY.md); E2E #2 |
| Synthetic showcase | ✅ | `src/db/showcase.ts`; reset in Settings |
| Cross-platform setup | ⚠️ | CI unit tests + build on Windows/macOS/Linux; E2E in Chromium (Linux CI, macOS local) and WebKit (macOS local); Firefox blocked locally |
| Tests and CI | ✅ | 165 Vitest + 16 Playwright (incl. axe-core scan); `.github/workflows/ci.yml` |
| Backup and restore | ✅ | `tests/integration/backup.test.ts`, E2E #11 |
| Meaningful docs | ✅ | `docs/` |
| Public-repo safety audit | ✅ | `npm run audit:repo` (also first step of CI) |

## Quality

| Criterion | Status |
|---|---|
| No known critical financial-accounting defects | ✅ none known |
| No known critical/high security vulnerabilities | ✅ none known for the documented single-user local mode; `npm audit` reported 0 vulnerabilities at install time |
| No fabricated test results | ✅ counts in [TESTING.md](TESTING.md) come from local runs |
| No fake accounting confirmations | ✅ success text only after API commit; E2E #5 covers the failure path |
| No unexplained money discrepancies | ✅ integrity check in Settings and property tests |

## Open risks and gaps

- Single-user local mode only; there is no hardened multi-user or internet deployment (**Deferred**).
- Database files and backups are not encrypted at rest.
- E2E: all 16 tests pass in Chromium (CI + local) and WebKit/Safari engine (local, `MIDAS_E2E_BROWSER=webkit`). Firefox is **Blocked** locally: Playwright's Firefox build failed to launch on the macOS 27.2 build host ("Could not find profile folder"); not yet exercised.
- Claude Code, Codex and OpenCode were not exercised with live model sessions (deliberately, for billing reasons).
- Performance was measured on one Apple-silicon machine in headless Chromium.
- No static, backend-free showcase build (**Deferred**).
- In-memory rate limits reset on restart. There is no 2FA, and no passphrase recovery.

## Owner acceptance steps before 1.0

1. Run `npm install && npm start` on your own machine; complete setup; explore the showcase.
2. Create a personal space, record a few entries, reverse one, import a CSV, make a backup and restore it.
3. Decide on a license (none is present; see [../THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)).
4. Approve `.mcp.json` in Claude Code, and trust the project in Codex if you want those integrations.
5. Decide whether and how to host anything publicly. The current recommendation is local use only.
