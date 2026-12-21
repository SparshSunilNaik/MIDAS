# Privacy

MIDAS is local-first. Your financial records stay on your computer unless **you** move them.

## What is stored, and where

| Data | Location |
|---|---|
| Owner display name, passphrase hash, sessions (hashed), list of spaces, settings | `~/.midas/system.db` (or `MIDAS_DATA_DIR`) |
| Accounts, entries, budgets, goals, schedules, imports, scenarios, holdings, AI reports and proposals | `~/.midas/spaces/<space>.db` |
| UI preferences (reduced motion, contrast, animation speed, collapsed panels) | browser `localStorage` (`midas.prefs`) |

On macOS and Linux the data directory and `spaces/` are kept at mode `0700` and every database file (with its `-wal`/`-shm`) at `0600`, so other local users cannot read them; on Windows your user-profile permissions apply.

**Encryption at rest:** the SQLite databases are *not* encrypted by MIDAS (`node:sqlite` has no SQLCipher). Turn on full-disk encryption — FileVault on macOS, BitLocker / Device Encryption on Windows, LUKS on Linux — and lock your OS account. See [SECURITY.md](SECURITY.md#encryption). Nothing is stored inside the repository folder. `.gitignore` also blocks `*.db`, backups, exports and `.env` files as a safety net.

## What leaves your machine

| Feature | Destination | When |
|---|---|---|
| Core app | none | never: no telemetry, analytics, crash reporting, CDN fonts or update checks |
| Ollama analysis | the Ollama server on **127.0.0.1** only | only after you enable it; the evidence pack for the task is sent |
| Claude Code / Codex / OpenCode | that tool's own provider | only when **you** run the tool and it calls MIDAS MCP tools. Only the one space named by `MIDAS_SPACE` is reachable, and your own spaces only after you enable *MCP access* for them in Settings. OpenCode's project default is local Ollama |
| Encrypted backups | a file you download | only when you click it; unreadable without the backup passphrase |
| Plain backups and exports | a file you download | only when you click it; **readable by anyone who gets the file** — MIDAS warns before a plain backup |

MIDAS never connects to banks or market-data services.

## Showcase

The *Aurelia* showcase is generated from a fixed seed: the fictional persona "Ada Lumen", fictional institutions and merchants, and fictional amounts. It contains no real data and can be reset in Settings → Finance spaces. Screenshots and test fixtures in this repository use only synthetic data.

## Deleting data

- Delete a personal space: Settings → Finance spaces → Delete (type the name to confirm). This removes its SQLite file.
- Delete everything: stop MIDAS and delete the data directory (`~/.midas`).
- Downloaded backups and exports are ordinary files. Delete them yourself.
- Sign out other browsers or devices: Settings → Signed-in sessions → *Sign out other sessions*.

## Sharing a screenshot

Use the showcase space, or check that no real names or amounts are visible. The showcase badge marks fictional data.
