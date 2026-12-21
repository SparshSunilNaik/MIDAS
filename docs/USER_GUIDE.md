# User guide

MIDAS records the finances you enter or import, keeps them in a proper double-entry ledger on your own computer, and shows them as a living pixel city. It does not connect to banks or move money.

## 1. Install and start

You need **Node.js 22.18 or newer** (the current LTS from <https://nodejs.org> is fine) and Git.

```bash
git clone https://github.com/SparshSunilNaik/MIDAS.git
cd MIDAS
npm install
npm start
```

The same commands work in Windows PowerShell, macOS Terminal and Linux shells. `npm start` builds the web app the first time (and whenever sources change), then prints:

```
  ◆ MIDAS  — the financial city of 2099
  http://127.0.0.1:4777
  First run — open http://127.0.0.1:4777/?setup=XXXXX-XXXXX
```

Open the printed **setup URL**. The setup code is filled in for you.

## 2. Create your owner profile

Choose a display name and a passphrase of at least 10 characters. The passphrase protects the MIDAS data on this computer and **cannot be recovered**, so keep it somewhere safe. You land in the **Aurelia showcase**, an entirely fictional city that is safe to play with and share.

## 3. Explore the showcase

- The **City** page shows the skyline, your net worth (book value), liquid balance and this month's income and spending.
- Click a building, or tab to its label, to inspect it. Click a courier to see what it carries.
- **Courier activity** (bottom right) lists recent events. ↻ replays a journey visually; it never posts anything.
- Use the controls at the bottom left to zoom, pan by dragging, pause, or change the speed (0.5×–4×).
- Showcase data is marked "Showcase · fictional data". Reset it any time in **Settings → Finance spaces → Reset**.

## 4. Create your own space

**Settings → Finance spaces → Create my space.** Pick a name, a base currency (INR, USD, EUR, GBP, JPY, SGD, AED, KWD, BHD, CHF, AUD, CAD) and *Starter categories* or *Nothing*. Each space is a separate file, and the top-bar selector switches between spaces.

## 5. Accounts and opening balances

**Ledger → + Account.** Choose Asset (bank, cash, wallet, savings, investment…), Liability (credit card, loan…), Income category or Expense category. For assets and liabilities, enter today's balance (or the amount owed) and MIDAS posts an opening-balance entry against *Opening Balances* equity. Accounts in a different currency are allowed but are reported separately; MIDAS never converts currencies.

## 6. Record transactions

Use **+ Record** in the top bar (or press **N**), or the *Dispatch a courier* panel on the City page.

| Type | Use it for |
|---|---|
| Expense | spending from a bank, wallet or credit card into a category |
| Income | money received into an account |
| Transfer | moving money between your own accounts, including paying a card bill; never counts as income or spending |
| Repay | paying a loan or card, optionally splitting out interest as an expense |
| Borrow | receiving borrowed money |

Watch the courier: it **waits** at its origin until the ledger confirms, then walks to its destination. If anything fails it shows **!** and goes home, and the message says nothing was posted. Double-clicking or a flaky connection never creates duplicates.

Ledger → **Journal entry** lets you post any balanced multi-line entry (splits, adjustments).

### Refunds, templates and copies (v1.0)

- **Refund** (Record → Refund): money given back for an earlier purchase. Pick the account it came back to and the category it reduces. A refund lowers that category's spending; it is never counted as income.
- **Templates**: fill in the form, then **Save as template**. Later pick it from **Templates…** — it only fills in the form. You still press Record.
- **Duplicate as new draft** (in any journal entry): copies an everyday entry into the form for a fresh posting with today's date. Nothing is posted until you press Record.
- The form remembers the account and category you used last time for each kind of entry (in this browser only).

## 7. Inspect and correct entries

Click any ledger row (or *View journal entry* in a toast) to see its exact debit and credit lines, the balance check, IDs, timestamps, source, and audit trail. Posted entries cannot be edited or deleted. To fix a mistake, choose **Reverse entry…**, give a reason and a date; MIDAS posts a mirror entry, and both stay visible.

The Ledger page also has search (description, payee, memo or entry ID), a date range, kind filters, pagination, and CSV/JSON export of the current range.

## 8. Reconcile an account

Select an account in the Ledger sidebar → **Reconcile**. Tick lines that appear on your statement and mark them *cleared* or *reconciled*, optionally with a statement date. Enter the statement balance to see the difference against your cleared total.

## 9. Budgets

**Budgets → Set a budget.** Pick a category, a monthly amount and optional rollover; it applies from the chosen month onward. Status is shown as text and shape as well as colour: ● on track, ◆ near limit (≥ 80%), ▲ over. An amber inspector visits the Expense Market when a category crosses 80% or 100%. The *How it is calculated* panel lists the exact formulas.

## 10. Savings goals and recurring items

**Goals → New goal:** a name, a target, an optional deadline, and optionally an account to earmark against. *Earmark* reserves money you already hold, and *Release* returns it. Earmarks never move money, never change net worth, and cannot exceed the account's balance. Each goal's tree in the Savings Garden grows with its progress.

**Goals → Recurring & upcoming:** create schedules (weekly, monthly, yearly, daily) for salary, rent, subscriptions or transfers. Due items are **not** posted until you click **Post** (or **Skip**). Tick *Auto* only if you want MIDAS to record due occurrences automatically; it checks at startup and every 15 minutes, and each date posts at most once.

## 11. Import a bank CSV

**Ledger → Import CSV** (or `/import`):

1. Choose a CSV (max 2 MB), or *Use synthetic sample*, plus the account it belongs to.
2. Map the columns (date, description, amount or debit/credit), the date format and the sign convention, and add optional rules such as "contains *Nimbus* → Groceries".
3. Review the preview: ready rows, duplicates with reasons, and errors.
4. Confirm. Re-importing the same file posts nothing, and each import can be rolled back from the history table.

Full schema: [IMPORT_EXPORT.md](IMPORT_EXPORT.md).

## 12. Reports, exports and backups

- **Reports:** monthly cash flow with savings rate, category breakdowns, net worth over time, unusual transactions, and export links.
- **Settings → Backup & restore:**
  - *Download backup* saves a checksummed JSON file of the active space.
  - *Validate* then *Restore* always creates a **new** space; your existing data is never overwritten.

## 13. Forecasts

**Forecasts** projects your liquid balance and net worth from your recent averages. Start from a preset (Rent +15%, lose income for 3 months, aggressive debt payoff, raise + trip) or build your own: spending changes, one-time events, recurring changes, debt plans, savings and emergency-fund targets. Each result shows its inputs, assumptions, formulas, sensitivity (±10%) and a heuristic uncertainty band. *Compare* overlays saved scenarios against the baseline. Everything here is **hypothetical** and never touches the ledger.

## 14. Portfolio

**Portfolio** tracks holdings you enter: trades (buy/sell with fees) and **manual** prices. It shows market value, cost basis, unrealized and realized gains (average cost) and allocation. Holdings without a price are shown as *unpriced* and are never estimated. There is no live market data and no trading. Do not also record the same investments as ledger assets, or you will count them twice.

## 15. AI Council

- The **MIDAS Analyst** is built in and needs no model. Choose a task (monthly report, budget review, unusual patterns…) and *Send a researcher*. Every number in the report comes from deterministic calculations, with the evidence and the actual steps shown.
- **Local Ollama** (optional): install Ollama and a model yourself, then enable it in the Council. Summaries are sent to `127.0.0.1` only.
- **Proposals:** the AI can only *propose* budget changes, re-categorisations or entries. Nothing changes until you approve, and approved proposals go through normal ledger validation.
- **Claude Code, Codex, OpenCode:** run them yourself from the repository folder; they connect through MCP. The Council shows copyable commands and billing notes. See [AI_INTEGRATIONS.md](AI_INTEGRATIONS.md).

## 16. Living city, observation and privacy (v1.0)

- **Atmosphere** (city toolbar): lighting — Night (classic), Day, Local time or Cinematic cycle — plus rain, ambient residents and sky life. These are scenery only and are saved per space.
- **Go to…** jumps to any of the nine buildings, even when panels cover part of the skyline. Both city panels collapse independently with their – / + buttons.
- **Savings Garden**: each goal gets a plot (protective oak, lantern tree, crystal plant, little house or blossom tree — choose it on the Goals page or let MIDAS pick from the name). Click a plot to inspect the goal.
- **Observation mode** — press **O**: the city fills the screen with a small toolbar (follow a courier, zoom, lighting, fullscreen). **Esc** returns.
- **Privacy mode** — press **P** or use the eye in the top bar: amounts and account names are masked on screen while someone is watching.
- Other shortcuts: **N** record, **/** search the ledger, **?** list of shortcuts.

## 17. Accessibility and comfort

- Everything works with the keyboard. Building labels in the city are buttons, and **N** opens the composer.
- **Settings → Display & motion:** *Reduced motion* (couriers appear at their destination, ambient animation stops; it also follows your OS setting), *High-contrast interface*, and *Pause city animation*.
- Every confirmation also appears as text, with a link to the journal entry.

## 18. Share MIDAS with friends

`npm run build:showcase` builds a backend-free, entirely fictional copy of Aurelia (see [SHOWCASE.md](SHOWCASE.md)). Friends can record demo entries and watch couriers without installing anything; nothing is saved or sent. Publishing it to GitHub Pages is a manual, owner-only step.

## Troubleshooting

| Problem | Fix |
|---|---|
| `EADDRINUSE` / port busy | macOS/Linux: `MIDAS_PORT=5000 npm start` · PowerShell: `$env:MIDAS_PORT=5000; npm start` |
| "Node.js 22.18 or newer" message | Upgrade Node, then run `npm install` again |
| Lost the setup code | Stop MIDAS and run `npm start` again; a new code is printed while no profile exists |
| "Session ended" | Sessions expire after 12 h idle or 7 days; sign in again |
| Forgot passphrase | There is no recovery (see below) |
| Use a different data folder | macOS/Linux: `MIDAS_DATA_DIR=/path npm start` · PowerShell: `$env:MIDAS_DATA_DIR="C:\path"; npm start` |

**Forgot passphrase.** MIDAS cannot recover it. Stop the server and move `~/.midas/system.db` (and any `system.db-wal`/`-shm` files) aside. On the next start MIDAS prints a new setup code. However, the list of personal spaces lived in `system.db`: their files stay in `~/.midas/spaces/` but are **no longer listed**, and there is currently no UI to re-attach them. The showcase is re-registered automatically. Keep regular backups (Settings → Backup & restore); a backup can always be restored into a new space.
