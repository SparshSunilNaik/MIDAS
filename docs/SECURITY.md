# Security

MIDAS is designed as a **single-user, local** application. It is **not** designed or tested for exposure to the internet or for multiple users. This document describes what is implemented; it is not a certification.

## Threat model

| In scope | Out of scope |
|---|---|
| Other websites open in the same browser (CSRF, DNS rebinding) | A compromised OS account or malware on the machine |
| Other local processes reaching the port | Public, multi-tenant hosting |
| Duplicate or replayed submissions | Physical access to an unlocked machine with the data directory |
| Malicious CSV, JSON or backup files | Supply-chain compromise of npm dependencies (mitigated only by lockfile + CI) |
| Prompt injection via imported descriptions | Sophisticated attacks on Ollama itself |

## Network exposure

- Binds to `127.0.0.1:4777` by default (`MIDAS_HOST`, `MIDAS_PORT`). A non-loopback host is **refused** unless `MIDAS_ALLOW_REMOTE=1`, and the startup message explains it belongs behind your own authenticated TLS proxy.
- **Host allow-list:** `127.0.0.1:<port>`, `localhost:<port>`, `[::1]:<port>` and anything in `MIDAS_ALLOWED_HOSTS`. Other `Host` headers get `421`, which blocks DNS rebinding.
- **Mutating API requests:** a present `Origin` must be in the allow-list (`MIDAS_ALLOWED_ORIGINS` adds more, e.g. the Vite dev server), and a present `Sec-Fetch-Site` must be `same-origin` or `none`. Otherwise `403`.

## Authentication and sessions (`src/server/system.ts`, `src/server/app.ts`)

- **First run:** creating the owner profile requires a setup code printed in the terminal that started the server, and only once (`409` afterwards). `MIDAS_SETUP_CODE` overrides the code for tests.
- **Passphrase:** at least 10 characters, NFKC-normalised, hashed with scrypt (N = 2¹⁵, r = 8, p = 1, 32-byte key, 16-byte random salt), compared in constant time. A failed login waits 400 ms.
- **Session cookie** `midas_sid`: 32 random bytes; `HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` when served over HTTPS. Only the SHA-256 of the token is stored.
- **Expiry:** 12 hours idle (sliding) and 7 days absolute. Expired sessions are purged when a new one is created. Changing the passphrase revokes every session.
- **CSRF:** every mutating request needs the per-session token in `X-MIDAS-CSRF` plus `Content-Type: application/json`.

## Abuse limits (in memory, reset on restart)

| What | Limit |
|---|---|
| Profile setup | 10 per 5 min per IP |
| Login | 10 per 5 min per IP |
| Passphrase change | 5 per 5 min per session |
| Any mutating API call | 600 per min per IP |
| AI task runs | 30 per min per session |
| Request bodies | 256 KB general · 3 MB under `/api/imports/*` · 60 MB under `/api/backup/*` |

## Response headers

`Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`, plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, a restrictive `Permissions-Policy`, and `Cache-Control: no-store` on API responses. Fonts are bundled locally; the app loads no third-party origins.

## Input handling

- Every route validates input with Zod. Money arrives as decimal strings and is parsed exactly per currency.
- Errors are mapped to `{error:{code,message}}`. Unexpected errors return a generic message; request bodies are not logged.
- SQL uses bound parameters only. Space file names are generated server-side and re-validated against `^[a-z0-9_]+\.db$` (no path traversal).
- **CSV:** at most 2 MB, 20 000 rows, 60 columns and 2 000 characters per cell. Binary content (NUL or mostly control characters) is rejected. Every cell is treated as text and nothing is evaluated. Exports neutralise formula injection: text cells starting with `= + - @ TAB CR` get a leading `'`, and quoting follows RFC 4180.
- **Backups:**
  - At most 50 MB and 500 000 journal lines; a SHA-256 checksum over the canonical tables.
  - Table and column whitelists are derived from a freshly migrated schema, not from the file; values must be primitives.
  - Referential and balance invariants are checked.
  - Restore writes **only to a new, non-existent file**, re-verifies the balances, and deletes the partial file on any failure.

## Financial safety

- No bank connections, payment gateways, trading, or stored financial credentials. Entries are records only, and the UI says so ("Recorded in MIDAS · not a bank transfer").
- Posted journal lines, entries, goal movements and audit records are immutable at the database level (triggers).
- Idempotency keys prevent duplicate postings from double-clicks, retries and concurrent submissions.

## AI safety

- Tools are bounded (size-limited lists, validated inputs). The only write tools create **pending proposals**. Approval by the owner runs through the same ledger validation, with idempotency key `proposal:<id>`.
- Ollama runs only after explicit consent in Settings / Council. It is **loopback only** (`OLLAMA_HOST` pointing elsewhere is refused), it never downloads models, and there is no fallback to other providers.
- Ledger data sent to a model is wrapped as untrusted data. Model output is schema-validated and grounding-checked (numbers must appear in the evidence). Model suggestions are restricted to budget changes and re-categorisations, which still need approval.
- MIDAS never launches Claude Code, Codex or OpenCode. Those CLIs reach MIDAS through the project MCP server, which exposes no filesystem or shell tools. See [AI_INTEGRATIONS.md](AI_INTEGRATIONS.md).

## Known limitations

- Single-user local mode only. **Do not expose MIDAS to the internet or share an instance between people.**
- SQLite files are **not encrypted at rest**; protect your OS account and the data directory. Backups contain your financial records in plain JSON.
- The passphrase cannot be recovered (see [USER_GUIDE.md](USER_GUIDE.md#troubleshooting)).
- No two-factor authentication.
- Rate limits are in memory and reset when the server restarts.
- CSP allows inline styles (`'unsafe-inline'` for `style-src`), because React style attributes are used.

## Reporting

This repository has no published security contact yet. The owner should add one before sharing more widely.
