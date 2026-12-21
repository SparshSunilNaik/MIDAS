<div align="center">

<img src="web/public/favicon.svg" width="44" height="44" alt="" />

# M I D A S

**Every transaction has a story.**

A private, local-first finance ledger presented as a living pixel-art city.
Double-entry bookkeeping underneath; couriers that walk your money between buildings on top.

<img src="docs/media/courier-journey.gif" width="860" alt="A gold courier carries a ₹860 expense parcel from the Treasury vault along the boulevard to the Expense Market (synthetic showcase data)" />

<sub>Synthetic showcase data. Animated recording of a real posting: the courier only leaves after the ledger has committed the entry.</sub>

</div>

---

MIDAS is a personal financial-intelligence harness that runs entirely on your own computer. It is a real accounting tool — exact integer money, balanced journals, immutable history, reversals, budgets, goals, recurring schedules, CSV import, reconciliation, forecasts and reports — and the whole book is also a small night-time metropolis called *MIDAS City*. Record an expense and a gold courier walks it from the Treasury to the Expense Market; reverse a mistake and a blue archivist files the correction. Click the courier and you get the exact journal entry.

> [!IMPORTANT]
> MIDAS **records** finances you enter or import. It never connects to a bank, never moves money, never places trades and sends nothing to the internet unless you explicitly enable an integration. A ledger entry is a record, not a payment.

<table>
  <tr>
    <td width="66%"><img src="docs/screenshots/city.jpg" alt="MIDAS City home: night skyline with Income Tower, Treasury, Expense Market, Debt Office and Ledger Archive; net worth and a courier dispatch panel overlaid" /></td>
    <td width="34%"><img src="docs/screenshots/mobile.jpg" alt="MIDAS on a phone: net worth, liquid, in and out figures above a compact skyline" /></td>
  </tr>
</table>

## What you can do

| | |
|---|---|
| **Ledger** | Accounts, double-entry journals, income / expense / **refund** / transfer / borrow / repayment (with interest split) / opening balances / multi-line journals, reusable templates, duplicate-as-draft, search and filters, reversals with full audit trail, reconciliation against statements, CSV & JSON export. |
| **Budgets** | Monthly limits per category, optional rollover (including overspend), 80 % warning and over-budget alerts that arrive in the city as an amber inspector. Transfers never count as spending. |
| **Savings Garden** | Goals as *earmarks* of money you already hold (never double-counted, can't exceed the account balance — and MIDAS warns if later spending leaves an account over-earmarked). Each goal gets a themed plot — protective oak, lantern tree, crystal plant, a little house built course by course — that grows with your actual progress. |
| **Recurring** | Salary, rent, SIPs and subscriptions as schedules — separate from posted entries. Post or skip each occurrence; auto-post only if you opt in per item. Time-zone aware, month-end safe, never posts the same date twice. |
| **Forecast Spire** | Deterministic what-if scenarios: income growth, category changes ("rent +15 % from month 4"), one-off shocks, recurring changes, debt payoff plans, emergency-fund and savings targets — with formulas, assumptions, sensitivity and an honest heuristic band. Never touches the ledger. |
| **Investment Observatory** | Manual portfolio tracker with average-cost basis, realized/unrealized gains, allocation and valuation history. Prices are yours; nothing is fetched or estimated. |
| **Imports** | Map any bank CSV (signed, debit/credit or direction columns; five date formats; Indian or European numbers), preview, detect duplicates, commit atomically, roll back. |
| **Backups** | Checksummed JSON backups, optionally **passphrase-encrypted** (scrypt + AES-256-GCM); restore always creates a *new* space after re-verifying every entry and balance. |
| **AI Council** | A deterministic analyst that explains cash flow, budgets, goals and unusual spending using exact ledger tools — plus an optional local Ollama model, and MCP access for Claude Code, Codex and OpenCode. AI can only *propose*; you approve every change. |

<table>
  <tr>
    <td><img src="docs/screenshots/ledger.jpg" alt="The Ledger: account list with balances and a precise journal table" /></td>
    <td><img src="docs/screenshots/journal-entry.jpg" alt="Journal entry drawer: debit and credit lines, balanced total, IDs, audit trail and reversal" /></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/forecasts.jpg" alt="Forecast Spire: scenario builder, projection chart with uncertainty band, sensitivity table" /></td>
    <td><img src="docs/screenshots/council.jpg" alt="AI Council: pixel portraits of controllers, a deterministic report with evidence and observed tool stages" /></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/goals.jpg" alt="Savings Garden goals with pixel trees and recurring schedules" /></td>
    <td><img src="docs/screenshots/budgets.jpg" alt="Budgets with rollover, status glyphs and formulas" /></td>
  </tr>
</table>

## A living city

<table>
  <tr>
    <td><img src="docs/screenshots/city-dusk.jpg" alt="Aurelia at dusk: violet-to-rose sky behind the skyline" /></td>
    <td><img src="docs/screenshots/city-day.jpg" alt="Aurelia by day: blue sky, the ringed planet faint above the skyline" /></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/savings-garden.jpg" alt="The Savings Garden with themed plots and the goal inspector open" /></td>
    <td><img src="docs/screenshots/observation-mode.jpg" alt="Observation mode: the city fills the screen with a slim toolbar" /></td>
  </tr>
</table>

- **Night is the classic look**; Day, Local time and a Cinematic cycle are optional, along with rain, sky traffic, shooting stars and a few ambient residents. All of it is scenery, saved per space — it never stands for a financial event.
- **Six couriers with personalities** — Oro, Bram, Fern, Vela, Ash and Quill — each with their own cargo. They wait for the ledger, deliver, and celebrate only what actually happened: a pennant for a completed goal, blossoms when a garden plot grows, a ✓ for reconciliation, a sealed vault for a backup.
- **Observation mode** (`O`) gives the whole screen to the city. **Privacy mode** (`P`) masks every amount and account name when someone is looking over your shoulder.

## Share it without installing: the static showcase

`npm run build:showcase` produces a backend-free, entirely fictional copy of Aurelia in `web/dist-showcase/` — the real renderer, real double-entry rules and real forecast engine running on synthetic data in the browser. Friends can record demo entries, watch couriers and try a what-if scenario; nothing is saved or sent. Preview it locally with `npm run preview:showcase` (http://127.0.0.1:4870/MIDAS/). Publishing to GitHub Pages is a deliberate, manual step — see [docs/SHOWCASE.md](docs/SHOWCASE.md).

<img src="docs/screenshots/static-showcase.jpg" alt="The static MIDAS showcase with a fictional-demonstration banner" width="100%" />

## Quick start

Requirements: **Node.js 22.18 or newer** (current LTS recommended) and git. No database server, Docker or cloud account. MIDAS has no native add-ons, so `npm install` works the same on macOS, Linux and Windows.

```bash
git clone https://github.com/SparshSunilNaik/MIDAS.git
cd MIDAS
npm install
npm start
```

`npm start` builds the web app on first run and serves everything at **http://127.0.0.1:4777**. The first time, the terminal prints a one-time setup link:

```
  ◆ MIDAS  — the financial city of 2099
  http://127.0.0.1:4777
  First run — open http://127.0.0.1:4777/?setup=7F0B2-9D62D
```

Open it, choose a passphrase, and you land in **Aurelia**, the fictional showcase city — 14 months of synthetic history for a made-up resident, ready to explore. When you're ready, go to **Settings → Finance spaces → Create my space** for your own private ledger (each space is a separate SQLite file).

| | macOS / Linux | Windows (PowerShell) |
|---|---|---|
| Different port | `MIDAS_PORT=5000 npm start` | `$env:MIDAS_PORT=5000; npm start` |
| Different data folder | `MIDAS_DATA_DIR=~/finance npm start` | `$env:MIDAS_DATA_DIR="$HOME\finance"; npm start` |
| Development (hot reload) | `npm run dev` → http://localhost:5173 | same |

Your data lives in `~/.midas` by default (`%USERPROFILE%\.midas` on Windows) — outside the repository, so it can never be committed by accident.

## How the city stays honest

The renderer never decides what happened. Every posting is committed first; the city only animates the persisted event.

```mermaid
sequenceDiagram
  participant U as You
  participant C as City
  participant API as MIDAS server
  participant L as Ledger (SQLite)
  U->>C: Record ₹860 expense
  C->>C: courier appears at the Treasury, waiting “…”
  C->>API: POST /api/operations (Idempotency-Key)
  API->>L: BEGIN IMMEDIATE — validate, insert entry + lines,<br/>verify Σdebits = Σcredits, domain event, audit — COMMIT
  API-->>C: entry + event id
  C->>C: courier walks to the Expense Market and delivers ✓
  Note over C,API: On any error the courier shows “!” and goes home.<br/>Nothing is reported as recorded.
```

Retries, double-clicks and refreshes reuse the same idempotency key, so an entry is posted at most once. Replays from the activity feed are labelled and never call the API.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React UI<br/>ledger · budgets · forecasts · council]
    City[Canvas city<br/>original pixel art]
  end
  subgraph Server[Node.js · Hono]
    API[HTTP API<br/>auth · CSRF · validation]
    AI[AI Council<br/>analyst · Ollama adapter · proposals]
  end
  subgraph Core[Domain core — pure TypeScript]
    Money[exact money]
    Ledger[double-entry rules]
    Fore[forecast engine]
  end
  DB[(SQLite per space<br/>immutable journal)]
  MCP[MCP server<br/>stdio] --- Core
  CLI[Claude Code · Codex · OpenCode] --> MCP
  UI <--> API --> Core --> DB
  City -. renders events .- UI
  AI --> Core
  Ollama[(Ollama · 127.0.0.1 only)] -. opt-in .- AI
```

Node's built-in TypeScript type-stripping runs the server without a build step; `node:sqlite` provides persistence with no native compilation. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/ARCHITECTURE_DECISIONS.md](docs/ARCHITECTURE_DECISIONS.md).

## AI Council

| Controller | How it connects | Status in this release |
|---|---|---|
| **MIDAS Analyst** | Built in, no model — every sentence is computed from ledger tools | Implemented · automatically tested |
| **Ollama** | Local HTTP on 127.0.0.1 only, after you enable it in the Council | Implemented · **live-tested** with `qwen3:4b` (schema-valid, grounded reports) |
| **Claude Code** | Project `.mcp.json` + `/midas-analyze`, `/midas-budget-review`, `/midas-scenario`, `/midas-report` | **Configured only** — recognised by `claude mcp get midas`; no model session run |
| **OpenAI Codex CLI** | Project `.codex/config.toml` with an explicit tool allow-list (trusted projects) | **Configured only** — `codex mcp get midas` resolves it; no model session run |
| **OpenCode** | `opencode.json` + restricted `midas` agent pinned to local Ollama | **Connection verified** (18 tools). A live run with local `qwen3:4b` made **0 tool calls** — not counted as working analysis |

MCP clients can only reach the space they are pointed at, and only after you enable MCP access for that space in Settings (the fictional showcase is open by default). MIDAS never launches Claude Code, Codex or OpenCode from the browser: they bill against your own subscription or provider accounts, whose limits MIDAS cannot see. Start them yourself from the repository root. No AI path can post, edit or delete anything — tools are read-only or create *pending proposals* that go through the same ledger validation when you approve them. Details: [docs/AI_INTEGRATIONS.md](docs/AI_INTEGRATIONS.md).

## Privacy & security

- Local-first: SQLite files on your disk, no telemetry, no analytics, no cloud sync.
- Single-user local mode: binds to `127.0.0.1`; owner passphrase (scrypt) → HttpOnly SameSite=Strict session, 12 h idle / 7 d absolute expiry; CSRF token on every write; Host and Origin allow-lists (DNS-rebinding protection); strict Content-Security-Policy; rate limits on sign-in.
- First-run setup requires a code printed in the server terminal, so another local process can't claim your city first. Settings lists your signed-in sessions and can sign out the others.
- Database files are owner-only (0600) on macOS/Linux. They are **not encrypted at rest** — use FileVault, BitLocker or LUKS; backups can be passphrase-encrypted.
- Imports are size-limited and parsed as text only; exports neutralise spreadsheet formula injection.

MIDAS is **not** designed to be exposed to the internet or shared by several people. See [docs/SECURITY.md](docs/SECURITY.md) and [docs/PRIVACY.md](docs/PRIVACY.md).

## Quality

| Check | Result |
|---|---|
| Unit + integration (Vitest) | **238 tests in 21 files**, including an independent financial audit with hand-derived values, a property-based test that random operation sequences keep debits = credits, concurrent writers, restart durability, and migration of genuine v0.9.0 databases and backups |
| Browser end-to-end (Playwright) | **21 tests** — passing in Chromium and WebKit locally and in Firefox on Linux CI — covering setup, security checks, every workflow, truthful couriers, failures, idempotency, refunds, templates, observation and privacy modes, per-space city preferences, an axe-core WCAG 2 A/AA scan of all ten pages, and mobile |
| Static showcase | 14 tests (Chromium + WebKit) against the production build under `/MIDAS/`: no backend requests, exact demo arithmetic, reset, mobile |
| CI | GitHub Actions: Linux (audit, typecheck, lint, tests, build, E2E, showcase), Linux Firefox E2E, Windows, macOS and Node 22 |
| Performance (Apple M4, synthetic) | 50,000 entries: ledger page 0.2 ms, 12-month cash flow 70 ms; city frame ≈ 1.1 ms with six couriers; idle city ≈ 3 % / paused ≈ 0.1 % main thread — faster than v0.9 despite the new atmosphere. Details: [docs/PERFORMANCE.md](docs/PERFORMANCE.md) |

## Known limitations

- One currency per journal entry; accounts in other currencies are reported separately — no exchange-rate conversion yet.
- Single-user, local only. No multi-user hosting or 2FA; databases rely on your disk encryption (backups can be encrypted).
- Portfolio prices are manual; no market data feeds.
- Forecasts are deterministic projections from your history and stated assumptions, not predictions — and nothing here is financial advice.
- Claude Code and Codex integrations are configured but were not exercised with live model sessions; small local models may not call tools through OpenCode.

## Documentation

[User guide](docs/USER_GUIDE.md) · [Showcase](docs/SHOWCASE.md) · [Ledger](docs/LEDGER.md) · [Financial models](docs/FINANCIAL_MODELS.md) · [Pixel city](docs/PIXEL_CITY.md) · [AI integrations](docs/AI_INTEGRATIONS.md) · [Import/export](docs/IMPORT_EXPORT.md) · [Security](docs/SECURITY.md) · [Privacy](docs/PRIVACY.md) · [Developer guide](docs/DEVELOPER_GUIDE.md) · [Testing](docs/TESTING.md) · [Performance](docs/PERFORMANCE.md) · [Handover](docs/HANDOVER.md) · [Release readiness](docs/RELEASE_READINESS.md) · [Changelog](CHANGELOG.md)

## License

This repository is public so it can be read and run, but **it does not include an open-source license**. Visibility of the source does not grant permission to redistribute or reuse it; all rights are reserved by the author unless a license is added. Third-party components keep their own licenses — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). All names, places and amounts in the showcase are fictional.
