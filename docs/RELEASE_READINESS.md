# Release readiness — v1.0.0-rc.1

Assessment of the v1.0 release-candidate acceptance criteria against the code and tests in this repository on 2026-12-22. **This is a release candidate, not 1.0.0.** The final tag requires the owner's review.

Legend: ✅ met with evidence · ⚠️ met with caveats · ❌ not met · ⛔ blocked

## Financial integrity

| Criterion | Status | Evidence |
|---|---|---|
| No unresolved critical accounting defects | ✅ | Independent audit (`tests/integration/financial-audit.test.ts`, 19 tests, hand-derived values). Five defects found and fixed, none critical: refunds booked as income, forecast ignoring SIP/loan-principal cash movements, diluted forecast averages, missing amount ceiling, invisible over-earmarks ([FINANCIAL_MODELS.md](FINANCIAL_MODELS.md#audit-v10)). |
| Independent reference calculations agree | ✅ | Audit suite + property test (`ledger.property.test.ts`) + independent 6-month forecast recompute |
| Journals remain balanced | ✅ | Validation, persisted balance re-check, `verifyIntegrity`, property test |
| Reversals preserve history | ✅ | Immutability triggers; reversal tests; E2E reversal |
| Imports are safe | ✅ | CSV limits and injection escaping; idempotent commits; duplicate detection; rollback (unit, integration, E2E) |
| Idempotency works | ✅ | Retries, double-clicks, 4 concurrent worker connections, restart durability, concurrent recurring settles |
| Savings are not double-counted | ✅ | Goals are earmarks (no ledger effect); earmarks capped at balance; `earmarkHealth` warns after later spending |
| Currency separation is correct | ✅ | Single-currency entries; other currencies reported separately (audit tests) |
| Forecasts remain isolated | ✅ | Scenario runs leave entries unchanged (integration + E2E) |
| Existing data migrates safely | ✅ | Genuine v0.9.0 databases and backups migrate/restore with every value preserved (`migration-v090.test.ts`, 15 tests); schema v2 is additive |

## Visual quality

| Criterion | Status | Evidence |
|---|---|---|
| Approved aesthetic preserved | ✅ | Night remains the default; palette, typography, navigation and composition unchanged; screenshots compared with the v0.9.0 baseline |
| City remains magnificent; animations meaningful | ✅ | Lighting, weather, residents (scenery, labelled); celebrations mapped from event types (`city-celebrations.test.ts`) |
| Couriers correspond to actual events | ✅ | Pending → confirm/fail flow unchanged; E2E courier tests; residents create no events (E2E) |
| Observation mode | ✅ | E2E (`O` hides chrome, `Esc` restores) and screenshots |
| Savings Garden | ✅ | Themed plots from stored progress; goal inspector reachable from controls (E2E) |
| Responsive layouts | ✅ | Mobile E2E (no horizontal overflow); mobile zoom regression fixed; screenshots inspected |
| No significant visual regressions | ⚠️ | Manual screenshot review at desktop and mobile; no automated visual-regression baseline |
| Accessibility | ⚠️ | axe-core WCAG 2 A/AA scan of all ten pages: no serious/critical violations; keyboard shortcuts, labels, reduced motion, high contrast. No manual screen-reader pass. |

## AI

| Criterion | Status | Evidence |
|---|---|---|
| All four controllers documented | ✅ | [AI_INTEGRATIONS.md](AI_INTEGRATIONS.md) |
| Configuration vs live-test distinguished | ✅ | Ollama **live-tested** (qwen3:4b, 26.2 s, schema-valid, grounded). Claude Code **configured only**. Codex **configured only**. OpenCode **connection verified**; a live local-model run made **0 tool calls** and is reported as a limitation, not success. Status map in `src/ai/providers.ts`, shown in the Council. |
| Ollama optional | ✅ | Consent gate (403 until enabled); everything works without it |
| AI cannot silently modify records | ✅ | Proposals only; approval goes through the ledger engine (`ai-tools.test.ts`) |
| No unexpected spending | ✅ | No paid provider code paths; CLIs never launched from MIDAS; OpenCode project config pinned to local Ollama |
| MCP space authorization | ✅ | Only the named space; personal spaces refused until enabled (`mcp-access.test.ts`) |

## Shareability

| Criterion | Status | Evidence |
|---|---|---|
| Static showcase builds and works without a backend | ✅ | `npm run build:showcase`; `tests/showcase/showcase.spec.ts` (14 tests, Chromium + WebKit) asserts zero `/api` requests under `/MIDAS/` |
| Fictional transactions and couriers work | ✅ | Demo expense changes net worth by exactly the amount; transfers leave net worth unchanged; refunds reduce spending |
| No private data included | ✅ | Data generated from the synthetic seed; repo audit passes |
| Deployment pending owner approval | ✅ | `.github/workflows/pages.yml` is manual-only with a typed confirmation; not run; Pages not enabled |

## Security

| Criterion | Status | Evidence |
|---|---|---|
| No known critical/high findings | ✅ | `security.test.ts` (23); `npm audit` 0 vulnerabilities |
| Authentication works | ✅ | E2E + session tests; session list/revoke; restart persistence |
| Finance-space isolation | ✅ | One SQLite file per space; per-space preferences; MCP per-space switch |
| Public-repo privacy audit passes | ✅ | `npm run audit:repo` (also first CI step) |
| No credentials or private data committed | ✅ | Audit; fixtures and media are synthetic |

## Engineering

| Criterion | Status | Evidence |
|---|---|---|
| Tests pass | ✅ | 238 Vitest, 21 E2E (Chromium, WebKit, Firefox-on-CI), 14 showcase |
| Production build passes | ✅ | `npm run build`, `npm run build:showcase` |
| Cross-platform CI | ✅ | Linux full + Firefox; Windows, macOS, Node 22 unit + build |
| Documentation accurate | ✅ | Updated for 1.0.0-rc.1 |
| Working tree clean | ✅ | At tag time |

## Open risks and gaps

- Single-user local mode only; not hardened for internet or multi-user hosting (**Deferred**).
- Databases are not encrypted at rest (`node:sqlite` has no SQLCipher) — rely on OS disk encryption; backups can be encrypted (**Deferred**: at-rest encryption).
- Firefox E2E evidence comes from Linux CI only; it is **blocked** locally on macOS 27.2.
- Claude Code and Codex were not exercised with live model sessions (billing-safety policy). Small local models may not use tools through OpenCode.
- Performance measured on one Apple-silicon machine in headless Chromium.
- No manual screen-reader pass; no automated visual-regression baseline.
- In-memory rate limits reset on restart; no 2FA; no passphrase recovery.

## Recommendation

All essential financial-integrity and security criteria pass. **Recommended as v1.0.0-rc.1.** Promote to 1.0.0 after the owner completes the acceptance steps below.

## Owner acceptance steps before 1.0.0

1. Restart MIDAS (`npm start`) — your existing data migrates to schema v2 additively; a pre-upgrade copy of your databases was saved under `~/.midas/backups/pre-1.0.0-rc.1/`.
2. Explore Aurelia at night, at dusk (Atmosphere → Cinematic cycle) and in observation mode (`O`); try privacy mode (`P`).
3. Create a personal space, add accounts, record an expense, a refund and a transfer; reverse one; set a budget; plant a goal; download an **encrypted** backup and restore it.
4. Preview the static showcase: `npm run build:showcase && npm run preview:showcase`, then decide whether to publish it (see [SHOWCASE.md](SHOWCASE.md)).
5. Approve `.mcp.json` in Claude Code and trust the project in Codex if you want those integrations; enable MCP access per space in Settings.
6. Decide on a license (none is present).
