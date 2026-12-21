# Developer guide

## Requirements

Node.js ≥ 22.18 (CI runs Node 24 on Linux/Windows/macOS, plus Node 22 on Linux). No database server, Docker or native build tools are needed.

## npm scripts

| Command | What it does |
|---|---|
| `npm start` | Build `web/dist` if sources are newer, then start the server (`scripts/start.ts`) |
| `npm run serve` | Start the server only (expects an existing build) |
| `npm run dev` | API server on :4777 (restarts on `src/` changes) + Vite dev server on :5173 with hot reload; open http://localhost:5173 |
| `npm run build` | Production build of the web app → `web/dist/` |
| `npm run typecheck` | `tsc --noEmit` for server/tests and for the web app |
| `npm run lint` / `npm run format` | Biome lint / format |
| `npm test` | Vitest: unit + integration suites |
| `npm run test:invariants` | Property-based ledger test + ledger service tests |
| `npm run test:e2e` | Playwright end-to-end suite (starts its own isolated server) |
| `npm run check` | typecheck + lint + test + build |
| `npm run mcp` | Run the MCP stdio server manually |
| `npm run build:showcase` / `preview:showcase` / `test:showcase` | Build the static fictional showcase into `web/dist-showcase/`, serve it at http://127.0.0.1:4870/MIDAS/, run its Playwright suite |
| `MIDAS_E2E_BROWSER=webkit\|firefox npx playwright test` | Run the E2E suite in another engine (one engine per run) |
| `npm run audit:repo` | Public-repository secret / private-data scan |
| `npm run midas -- <spaces\|verify\|balances\|backup>` | CLI companion: list spaces, verify integrity, print balances, write a backup |

Environment variables: `MIDAS_DATA_DIR`, `MIDAS_PORT`, `MIDAS_HOST`, `MIDAS_ALLOW_REMOTE`, `MIDAS_ALLOWED_HOSTS`, `MIDAS_ALLOWED_ORIGINS`, `MIDAS_SETUP_CODE` (tests), `MIDAS_SPACE` (MCP), `OLLAMA_HOST` (loopback only).

## Layout

See [ARCHITECTURE.md](ARCHITECTURE.md) for layers and [HANDOVER.md](HANDOVER.md) for a file-by-file map.

## Conventions

- **TypeScript runs natively** in Node. Use only erasable syntax (no `enum`, parameter properties or namespaces) and import relative files with the `.ts` extension. The web app imports shared code from `../../../src/core/*.ts`.
- **Money:**
  - Integer minor units only; parse user input with `parseAmount(value, currency)`.
  - Never use floats for amounts. Display-only ratios are fine.
  - API payloads carry amounts as decimal strings, except scenario specs, which use minor units and basis points.
- **Ledger:** never `UPDATE`/`DELETE` posted data (triggers will abort anyway). Corrections are reversals. New write paths must go through `Space.post`/`postOperation` so validation, idempotency, events and audit stay consistent.
- **Domain first:** rules go in `src/core` (pure) or `src/db` (persistence), with tests; HTTP routes stay thin (Zod parse → service call).
- **Truthful UI:** never show success before the API confirms; label simulations and replays.
- **Synthetic data only** in tests, fixtures, screenshots and docs.

## Recipes

### Add an operation type
1. Extend the `Operation` union and `operationToDraft` in `src/core/ledger.ts`, and add it to `ENTRY_KINDS` if it is a new kind.
2. Add a unit test with hand-computed lines in `tests/unit/ledger.test.ts`.
3. Extend `OperationSchema`/`toOperation` in `src/server/routes-finance.ts`.
4. If needed, map its journey in `journeyForEvent` (`src/core/city.ts`) and add a tab to `web/src/components/Composer.tsx`.

### Add a building or agent
- Building: add a `Building` object to `BUILDINGS` in `web/src/city/world.ts` (`paint` for static art, optional `glow` for per-frame light), extend `DISTRICTS`/`DISTRICT_LABEL`, and if accounts should route there, extend `districtForAccount` in `src/core/city.ts`. Keep the world width at 1024 or adjust `WORLD_W`.
- Agent: add a 12-wide body grid and palette to `ART` in `web/src/city/sprites.ts`, extend `AGENTS` in `src/core/city.ts`, and use it in `journeyForEvent`.
- Visual state must be derived from API data in `web/src/city/state.ts`, never computed independently.

### Add an AI / MCP tool
Add it to the registry in `src/ai/tools.ts` (Zod input, bounded output, a `readOnly` flag). Read tools must not write; write tools may only create pending proposals. The MCP server (`src/mcp/main.ts`) and the HTTP catalogue pick it up from the registry. Add a test to `tests/integration/ai-tools.test.ts`.

### Add an API route
Put it in the matching `src/server/routes-*.ts`, validate with `body()`/`query()` from `http.ts`, and throw `LedgerError`/`HttpError` for expected failures. Mutations automatically require CSRF and a session.

## Testing

- Unit and integration tests use temporary SQLite files (`tests/helpers/space.ts` → `tempSpace()`), never `~/.midas`.
- Prefer **independent expected values**: compute expected balances by hand in the test, not with the function under test.
- The E2E suite (`tests/e2e/midas.spec.ts`) runs serially against `scripts/e2e-server.ts`, which wipes `tests/e2e/.tmp/data` on every run.
- Details and current counts: [TESTING.md](TESTING.md).

## Visual checks and measurements

```bash
node scripts/screenshots.ts /tmp/midas-shots                    # all pages, synthetic data
node scripts/screenshots.ts /tmp/midas-shots --only=city,ledger  # subset
node scripts/benchmark.ts --browser                              # performance report (Markdown)
```

Both scripts start their own server on a random port with a temporary data directory and delete it afterwards. Names for `--only`: `auth, city, journey, ledger, budgets, goals, forecasts, portfolio, council, reports, import, settings, entry, mobile`.

## CI

`.github/workflows/ci.yml`:
- **Linux (Node 24):** repository audit, typecheck, lint, unit/integration tests, build, Playwright E2E. Uploads the Playwright report on failure.
- **Windows (Node 24), macOS (Node 24) and Linux (Node 22):** unit/integration tests and build.

No secrets or paid APIs are used.

## Before pushing

```bash
npm run check && npm run test:e2e && npm run audit:repo
```

Never commit databases, backups, exports or `.env` files. `.gitignore` blocks the common patterns, and the audit script fails on them.
