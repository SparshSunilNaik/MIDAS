# Architecture decisions

Short records of the decisions that shape MIDAS. Status: all *Accepted* unless noted.

### ADR-01 · Native TypeScript type stripping, no server build
Node ≥ 22.18 runs `.ts` directly. The server, MCP server, scripts and tests run without a compile step. Consequence: `erasableSyntaxOnly` (no enums, no parameter properties, no namespaces) and relative imports with explicit `.ts` extensions. TypeScript 5.9 is used for type-checking only (`npm run typecheck`).

### ADR-02 · `node:sqlite` instead of better-sqlite3 / Drizzle
The built-in synchronous SQLite driver needs no native addon compilation, which keeps Windows/macOS/Linux installs to `npm install`. SQL is hand-written in a thin layer (`src/db/sqlite.ts`) so every financial query is auditable. Trade-off: no ORM migrations or query builder; migrations are numbered SQL strings in `src/db/schema.ts`.

### ADR-03 · One SQLite file per finance space
The showcase and each personal space are separate files under `<data>/spaces/`. Isolation is physical, backups/restores are per space, and resetting the showcase cannot touch personal data. A small `system.db` holds the profile, sessions and the registry.

### ADR-04 · Integer minor units for money
All amounts are safe integers of the currency's minor unit with explicit exponents (INR 2, JPY 0, KWD 3 …). Parsing rejects extra precision instead of rounding; ratios use BigInt with an explicit rounding mode (half-even by default). No floats hold money.

### ADR-05 · Immutable journal; corrections are reversals
SQLite triggers abort any UPDATE/DELETE on journal entries, journal lines, goal movements and the audit log. Mistakes are corrected with a mirror reversal linked by `reverses_id`. Reconciliation status lives in a separate table so lines stay immutable.

### ADR-06 · Domain events written in the same transaction as the entry
An event exists if and only if its entry committed. The city animates events, so it can never show a delivery for something that was not recorded. Bulk imports suppress per-row events and emit one `import.committed` event.

### ADR-07 · Canvas 2D instead of PixiJS
The city is ~10 buildings, ≤7 live agents and a few animated layers. Canvas 2D with pre-rendered static layers costs about 1 ms per frame (see [PERFORMANCE.md](PERFORMANCE.md)) and avoids a WebGL dependency and its failure modes.

### ADR-08 · Custom SVG charts
Six small chart components (`web/src/components/Charts.tsx`) give exact control over typography, palette and money formatting (axis ticks are whole minor units) without a charting dependency.

### ADR-09 · Savings goals are earmarks, not ledger accounts
Contributing to a goal reserves part of an existing asset account's balance and does not create journal entries, so net worth is never double-counted. Total earmarks against an account may not exceed its balance. Users who want to physically separate money record a normal transfer to a savings account first.

### ADR-10 · Portfolio is an off-ledger tracker
Holdings, trades and manual prices are tracked separately with average-cost accounting. They create no journal entries; users should not also record the same investments as ledger assets. Market value uses manual prices only; unpriced holdings are excluded, never estimated.

### ADR-11 · Deterministic analyst first, optional local model second
The built-in MIDAS Analyst composes reports purely from deterministic tool output, so AI features work with no model. Ollama is opt-in, loopback-only, and its output is schema-validated and grounding-checked. There is no automatic fallback to any other provider.

### ADR-12 · Subscription CLIs connect via MCP; MIDAS never launches them
Claude Code, Codex and OpenCode bill against the user's plan or configured providers, which MIDAS cannot observe. MIDAS ships project-level MCP config and slash commands instead of executing these CLIs from the browser. Status: direct browser execution **Blocked** by this policy.

### ADR-13 · Local single-user auth with a first-run setup code
A passphrase (scrypt) protects the local profile. The first-run setup requires a code printed in the server terminal, so another local process or web page cannot claim the profile first. Public multi-user hosting is explicitly out of scope.

### ADR-14 · Biome for linting
`typescript-eslint` lagged the TypeScript versions available at build time; Biome 2 is a single fast binary covering TS/TSX/CSS. Some strict a11y rules that produced false positives (canvas, SVG hover targets with table equivalents) are disabled deliberately in `biome.json`.

### ADR-15 · City canvas rendered at CSS resolution
Pixel art does not benefit from a retina backing store. Rendering at CSS pixels and upscaling with `image-rendering: pixelated` cut idle main-thread time roughly in half in measurements, with no visible quality change.
