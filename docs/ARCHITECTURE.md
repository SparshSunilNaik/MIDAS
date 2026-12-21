# Architecture

MIDAS is a single local Node.js process that serves a JSON API and a pre-built React app. All financial truth lives in SQLite; the pixel city is a *view* of persisted domain events and never a source of balances.

## Layers

| Layer | Location | Responsibility |
|---|---|---|
| Domain core (pure) | `src/core/` | Exact money (`money.ts`), double-entry rules and operations (`ledger.ts`), dates, CSV parsing/mapping (`csv.ts`), forecast engine (`forecast.ts`), portfolio maths (`portfolio.ts`), event → courier journey mapping (`city.ts`). No I/O. Shared with the web app. |
| Persistence & services | `src/db/` | SQLite schema + immutability triggers (`schema.ts`), the `Space` ledger service (`space.ts`), analytics, budgets/goals/recurring (`planning.ts`), imports, exports, backup/restore, scenarios, portfolio, synthetic showcase seed. |
| AI orchestration | `src/ai/` | Bounded deterministic tools, deterministic analyst, Ollama adapter, proposals + approval, controller status. See [AI_INTEGRATIONS.md](AI_INTEGRATIONS.md). |
| HTTP application | `src/server/` | Hono app: security middleware, auth/sessions, spaces registry (`system.ts`), route groups (`routes-*.ts`), static file serving. Entry: `main.ts`. |
| MCP interface | `src/mcp/main.ts` | stdio MCP server exposing the same AI tools to Claude Code, Codex and OpenCode. |
| Web app | `web/src/` | React 19 SPA: pages, components, the Canvas 2D city (`web/src/city/`). Built by Vite into `web/dist/`. |

```mermaid
flowchart LR
  subgraph Browser
    UI[React pages & composer] --> BUS[city/bus.ts]
    BUS --> ENG[CityEngine<br/>Canvas 2D]
    UI -->|fetch + CSRF + Idempotency-Key| API
    POLL[event poller 4 s] -->|GET /api/events?after=seq| API
    POLL --> BUS
  end
  subgraph "Node process (127.0.0.1:4777)"
    API[Hono app<br/>security middleware] --> SVC[Space service<br/>src/db]
    API --> AI[AI layer<br/>src/ai]
    AI --> SVC
    SVC --> CORE[src/core<br/>pure domain rules]
    SVC --> DB[(space SQLite file)]
    API --> SYS[(system.db<br/>profile, sessions, spaces)]
    AI -.loopback only, opt-in.-> OLL[Ollama 127.0.0.1:11434]
  end
  MCP[src/mcp/main.ts stdio] --> SVC
  CLI[Claude Code / Codex / OpenCode<br/>started by the user] --> MCP
```

## Data layout

```
~/.midas/                 (override with MIDAS_DATA_DIR)
├── system.db             owner profile (scrypt hash), sessions (sha256 of token), spaces registry, settings
└── spaces/
    ├── showcase.db       synthetic, fictional "Aurelia" showcase (resettable)
    └── spc_<id>.db       one file per personal or restored space
```

Each space file is self-contained: accounts, immutable journal entries and lines, reconciliation status, append-only audit log, domain events, idempotency keys, budgets, goals, recurring schedules, import batches, scenarios, holdings, AI reports and proposals. Schema: `src/db/schema.ts` (versioned via `PRAGMA user_version`).

## Posting an operation (truthful courier flow)

```mermaid
sequenceDiagram
  participant U as User (Composer)
  participant C as CityEngine
  participant A as API /api/operations
  participant S as Space.post (one IMMEDIATE transaction)
  U->>C: dispatchPending(kind, from, to) — courier waits at origin ("…")
  U->>A: POST {operation} + Idempotency-Key + X-MIDAS-CSRF
  A->>S: operationToDraft → post(draft)
  Note over S: idempotency lookup (replay → stored result)<br/>validateDraft (balanced, currencies, accounts, date)<br/>insert entry + lines<br/>re-sum persisted lines = 0<br/>emit domain event (same tx)<br/>append audit record
  S-->>A: COMMIT → {entry, event, replayed}
  A-->>U: 201 (or 200 when replayed)
  U->>C: confirm({eventId, entryId}) — courier walks and delivers ✓
  U->>U: toast "recorded in the ledger" + link to entry
  alt validation or network failure
    S-->>A: ROLLBACK (nothing persisted)
    A-->>U: 4xx/5xx {error}
    U->>C: fail(message) — courier shows "!" and returns home
  end
```

Success text comes from the API response, never from the animation. Events created elsewhere (imports, recurring auto-post, MCP proposals, other tabs) are picked up by the web poller (`GET /api/events?after=<seq>` every 4 s while the tab is visible) and animated once.

## Request pipeline (server)

1. Host allow-list → `421` for unknown hosts (DNS-rebinding defence).
2. Security headers (CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, COOP/CORP, `Permissions-Policy`); `Cache-Control: no-store` on `/api/*`.
3. For mutating `/api/*`: Origin and `Sec-Fetch-Site` checks, per-IP mutation rate limit.
4. Session lookup (cookie `midas_sid`) except public auth endpoints; CSRF header check on mutations.
5. Active space resolved from the session; route handler; Zod validation; errors mapped to `{error:{code,message}}` (internal errors never leak details).

Details: [SECURITY.md](SECURITY.md).

## Web app

- Router: tiny history-based router (`web/src/lib/router.tsx`); pages are lazy-loaded except the City.
- Data: `useApi` hook (GET + abort + refetch on `invalidate()`), global store via `useSyncExternalStore` (`web/src/lib/store.ts`).
- Writes go through `api.post` with the CSRF header; financial writes add an idempotency key and retry on network failure with the same key (`postWithRetry`).
- The city engine is attached to a module-level bus (`web/src/city/bus.ts`) so any page can dispatch couriers; when the city is not mounted the handles are no-ops and the UI still confirms in text.

## Related documents

[LEDGER.md](LEDGER.md) · [FINANCIAL_MODELS.md](FINANCIAL_MODELS.md) · [PIXEL_CITY.md](PIXEL_CITY.md) · [ARCHITECTURE_DECISIONS.md](ARCHITECTURE_DECISIONS.md) · [SECURITY.md](SECURITY.md)
