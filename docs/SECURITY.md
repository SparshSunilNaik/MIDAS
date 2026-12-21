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
- **Expiry:** 12 hours idle (sliding) and 7 days absolute. Expired sessions are purged when a new one is created or listed. Changing the passphrase revokes every session. Sessions survive a server restart (they live hashed in `system.db`).
- **Session management:** Settings → *Signed-in sessions* lists active sessions (signed in, last active, expiry) and can sign out one or all others (`GET /api/auth/sessions`, `DELETE /api/auth/sessions/:handle`, `POST /api/auth/sessions/revoke-others`). The UI only ever sees a short public *handle* derived from the stored hash — never the cookie token, the stored hash or the CSRF secret. Revocation takes effect on the very next request.
- **Sign-in rotates sessions:** logging in always issues a fresh token, and a session cookie presented with the login request is deleted (no session fixation).
- **CSRF:** every mutating request needs the per-session token in `X-MIDAS-CSRF` plus `Content-Type: application/json`.

## Abuse limits (in memory, reset on restart)

| What | Limit |
|---|---|
| Profile setup | 10 per 5 min per IP |
| Login | 10 per 5 min per IP |
| Passphrase change | 5 per 5 min per session |
| Any mutating API call | 600 per min per IP |
| AI task runs | 30 per min per session |
| Encrypted backup downloads | 20 per 5 min per session |
| Encrypted backup decrypt attempts (validate / restore) | 10 per 5 min per session |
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
- **MCP space authorization:** one MCP process exposes exactly the space named by `MIDAS_SPACE`. Only the fictional showcase is open by default; every other space is refused until the owner enables *MCP access* for it in Settings (audited). Codex's project config additionally pins an `enabled_tools` allow-list.

## Files and permissions

- The data directory (`~/.midas`, or `MIDAS_DATA_DIR`) and `spaces/` are set to `0700`; `system.db`, every space database and their `-wal`/`-shm` files to `0600` (POSIX only — on Windows the user-profile ACLs apply).
- The server, MCP server and CLI set `umask 077` at start, so any file they create later (WAL files, CLI backups) is owner-only from birth.
- The CLI writes backups with mode `0600` and refuses to overwrite an existing file.

## Encryption

- **Backups:** Settings → Backup offers an **encrypted** backup (default) protected by a passphrase: scrypt (N = 2¹⁵, r = 8, p = 1, random 16-byte salt) derives a 256-bit key; AES-256-GCM (random 12-byte IV, 16-byte tag) encrypts the backup JSON, with the format/version/KDF/salt/cipher/IV header bound as associated data. Every primitive is from `node:crypto`; no custom cryptography. A wrong passphrase or any modified byte (ciphertext, tag, salt, IV, parameters) is rejected and nothing is restored. CLI: `MIDAS_BACKUP_PASSPHRASE=… npm run midas -- backup --encrypt`. Tests: `tests/integration/backup-encrypted.test.ts`, plus the HTTP path in `security.test.ts`.
- **Plain backups and exports** are readable JSON/CSV; the UI warns before a plain backup download.
- **Databases at rest are not encrypted.** `node:sqlite` has no SQLCipher support, and swapping the storage engine (a native add-on plus an irreversible migration of every ledger) was judged riskier than the benefit for a local single-user app. **Use full-disk encryption** — FileVault (macOS), BitLocker or Device Encryption (Windows), LUKS (Linux) — and a locked OS account. Encrypted backups protect copies that leave the machine.
- **Backup validation** also rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`) anywhere in the document's first levels.

## Known limitations

- Single-user local mode only. **Do not expose MIDAS to the internet or share an instance between people.**
- SQLite files are **not encrypted at rest**; rely on OS full-disk encryption and your OS account. Plain backups and exports are readable — prefer encrypted backups.
- The passphrase cannot be recovered (see [USER_GUIDE.md](USER_GUIDE.md#troubleshooting)).
- No two-factor authentication.
- Rate limits are in memory and reset when the server restarts.
- CSP allows inline styles (`'unsafe-inline'` for `style-src`), because React style attributes are used.

## Verification

`tests/integration/security.test.ts` drives the real Hono app in-process against a temp data dir: unknown Host → 421 (incl. `localhost` without the port), cookie attributes, CSP/anti-framing headers, cross-origin and cross-site writes → 403, missing/wrong CSRF → 403, form-encoded bodies → 415, oversized bodies → 413, every API family → 401 without a session, setup code required and single-use, wrong passphrase → 401, login rotation (old cookie dead), logout invalidation, malformed cookies, session listing exposes no secrets, two tabs vs. a second device with immediate revocation, revoke-others, persistence across a restart, idle and absolute expiry, hashed token storage, unknown/path-like space ids → 404, owner-only file modes, and the encrypted backup HTTP path (wrong passphrase creates no space). `npm audit`: 0 vulnerabilities (2026-12-22).

## Reporting

This repository has no published security contact yet. The owner should add one before sharing more widely.
