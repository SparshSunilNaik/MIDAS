# Financial models

All calculations use integer minor units, are deterministic, and run in the base currency of the space. Amounts in other currencies are reported separately and never converted.

## Cash flow and net worth (`src/db/analytics.ts`)

| Measure | Formula |
|---|---|
| Income (period) | Σ credits − Σ debits on income accounts |
| Expense (period) | Σ debits − Σ credits on expense accounts |
| Net cash flow | income − expense |
| Savings rate | net ÷ income (undefined when income = 0), shown in basis points |
| Net worth (date) | Σ asset balances − Σ liability balances, as of the date (inclusive) |
| Liquid | assets with subtype cash, bank, wallet or savings |

Transfers touch only asset/liability accounts and are therefore excluded automatically. Reversals net out in the period of the reversal date.

**Unusual transactions:** an expense line is flagged when its amount is ≥ 3 × the median line in its category. The category needs at least 4 lines in the window, and amounts that recur identically 3 or more times (subscriptions, rent) are excluded.

## Budgets (`src/db/planning.ts`)

For category C in month M:

```
base(M)      = amount of the budget row with the latest start_month ≤ M
carry(M)     = rollover ? available(M−1) − spent(M−1) : 0      (may be negative)
available(M) = base(M) + carry(M)
spent(M)     = natural expense change of C in M
remaining(M) = available(M) − spent(M)
status       = over if spent > available; warning if spent ≥ 80% of available; else ok
```

Changing a budget inserts a new row starting that month, so history is preserved. After an expense posts, a `budget.alert` event is emitted when the category crosses 80% or 100%.

## Savings goals (earmarks)

Goals reserve part of an existing asset account's balance. They create **no journal entries** and do not change net worth.

- Contribution: `amount ≤ account balance − all earmarks against that account`. Otherwise `insufficient_funds`.
- Withdrawal: cannot exceed what is allocated to the goal.
- Progress = allocated ÷ target. Stages: `seed` < 10% ≤ `sprout` < 35% ≤ `young` < 70% ≤ `mature` < 100% ≤ `complete`.
- Monthly needed = ⌈remaining ÷ months until the deadline month⌉.
- Goal movements are immutable and idempotent (with `Idempotency-Key`). They emit `goal.contributed`, `goal.withdrawn` or `goal.completed`.

## Recurring schedules

- Frequencies: daily, weekly, monthly, yearly, with an interval of 1–366. The n-th occurrence is computed from the anchor date. Monthly and yearly schedules keep the anchor's day, clamped to short months (31 Jan → 28 Feb → 31 Mar).
- "Today" is evaluated in each template's IANA time zone.
- Scheduled items are separate from posted entries. Settling an occurrence (`post` or `skip`) is recorded in `recurring_runs`, keyed by template and due date, and posting uses the idempotency key `recurring:<id>:<date>`. The same occurrence can never post twice, and dates that are not real occurrences are rejected.
- **Auto-post is opt-in per template.** The server runs it at startup and every 15 minutes for non-showcase spaces. Failures are audited, not retried silently.
- Monthly equivalents of active schedules are available to forecasting (`recurringMonthlyCommitments`).

## Forecasts and scenarios (`src/core/forecast.ts`, `src/db/scenarios.ts`)

**Baseline:**
- Inputs are averages over the trailing N complete months (default 6, range 1–36): base income, base expense per category, and the standard deviation of monthly expenses.
- **Effective look-back (v1.0):** averages use only months with history. If the first income/expense entry falls inside the window, N shrinks to the months from that entry to last month, so a space that started 2 months ago is not divided by 6. The baseline reports the effective `lookbackMonths`.
- **Other liquid flows (v1.0):** average monthly transfers between liquid accounts (cash, bank, wallet, savings) and non-liquid balance-sheet accounts (investments and other assets, loans and other non-card liabilities), e.g. a SIP or loan principal. They are neither income nor expense, but they move liquid money every month, so they continue in the projection as `otherFlows`. Credit cards are excluded because card spending is already counted as expense. A debt plan for a liability replaces that liability's historical flow (no double counting). One-off movements inside the window are averaged like everything else and listed by name in the assumptions.
- The projection starts next month, from today's posted liquid balance and net worth.
- With no history, the first assumption reads "Insufficient history" instead of inventing data.

**Scenario specification** (validated by Zod; amounts in minor units, percentages in basis points):
- months (1–120)
- annual income growth
- expense changes per category or all, starting at a month offset (changes add in basis points)
- one-time shocks
- recurring changes over a window
- debt plans
- savings target
- emergency-fund months

Formulas (`FORECAST_FORMULAS`):

| Name | Expression |
|---|---|
| Income (month t) | baseIncome × (1 + g)^⌊t/12⌋, each annual step rounded half-even; + positive recurring changes |
| Expense (month t) | Σ category base × (1 + Σ active changeBp / 10 000); + \|negative recurring changes\| |
| Debt interest | round_half_even(balance × APR / 12 / 10 000) |
| Debt payment | min(monthlyPayment, balance + interest) |
| Other liquid flows | Σ historical monthly averages of liquid ↔ non-liquid balance-sheet transfers, excluding liabilities covered by a debt plan |
| Net (month t) | income − expense + shocks − debtPayments + otherFlows (= change in liquid balance) |
| Liquid (month t) | liquid(t−1) + net(t) |
| Net worth (month t) | netWorth(t−1) + income − expense + shocks − debtInterest |
| Uncertainty band | liquid(t) ± round(σ_expense × √(t+1)) — heuristic, not a probability |
| Emergency-fund coverage | endLiquid ÷ average projected monthly expense |

**Outputs:**
- monthly rows, plus a summary: end liquid and net worth, minimum liquid and its month, months to the savings target, emergency-fund coverage and target month, and per-debt payoff (with a `paymentTooLow` flag)
- sensitivity of end liquid to income ±10% and expenses ±10%
- the assumptions in plain language, the formulas, and a disclaimer
- comparisons of up to 8 scenarios, with differences measured against the first

Scenarios **never** create journal entries. A run emits a `scenario.run` event so the analyst courier visits the Forecast Spire.

## Portfolio (`src/core/portfolio.ts`, `src/db/portfolio.ts`)

- An off-ledger tracker of holdings, trades and manual price snapshots.
- Average-cost method:
  - Buys add the quantity, plus cost = quantity × price + fees.
  - Sells remove cost = round_half_even(cost × qtySold ÷ qty); selling everything removes exactly all remaining cost.
  - Realized gain = proceeds − fees − removed cost.
- Selling more than is held at that date is rejected. The full trade history is re-validated inside the transaction.
- Valuation uses the latest **manual** price on or before the date. Without a price, the holding is `unpriced`: its value is null and it is excluded from totals. It is never estimated.
- Allocation is by asset class, using a largest-remainder split that sums to exactly 10 000 bp. Valuation history uses month-end prices.
- There is no market data, no trading, and no investment recommendations.

## Audit (v1.0)

An independent audit read the implementation and checked it with new adversarial tests whose expected values are derived by hand (arithmetic in the test comments): `tests/integration/financial-audit.test.ts` (19 tests) and `tests/integration/migration-v090.test.ts` (15 tests).

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Are transfers ever counted as income or spending? | No. Transfers (asset↔asset, bank→card payment, card→bank cash advance, bank→investment) touch only balance-sheet accounts; cash flow, category totals and budgets read only income/expense accounts. | `Q1` test |
| 2 | Do refunds distort category spending or cash flow? | Fixed in v1.0. Refunds were previously recorded as *income*, which inflated income and left category spending overstated. The new **refund** operation (Dr account, Cr expense category) nets the category, cash-flow expense and budgets. A refund in a later month with no purchases makes that month's category total negative; this is intended, and multi-month totals net to zero. | `Q2` tests |
| 3 | Can savings allocations exceed available assets? | Not at contribution time: earmarks cannot exceed the account balance. Later spending or reversals can leave the earmarks larger than the balance; `earmarkHealth()` and each goal's `overEarmarked` report the shortfall. Allocations are never changed automatically, and earmarks never change net worth. | `Q3` test |
| 4 | Are reversed entries handled consistently by reports? | Yes. Cash flow, category totals, budgets and net worth net the mirror lines; unusual-transaction detection excludes both the reversed entry and its reversal. A reversal posts on its own date, so a reversal dated in a later month moves the correction into that month, and the two months still net to zero. | `Q4` tests |
| 5 | Do month boundaries or time zones produce wrong totals? | No. Transaction dates are calendar dates (Jan 31 and Feb 1 land in their own months; Feb 29 is handled). "Today" is computed per zone; for example 20:00 UTC on Jan 31 is Feb 1 in Asia/Kolkata. Rollover across the year boundary is exact. | `Q5` tests |
| 6 | Can recurring events post twice? | No. `recurring_runs` has the primary key (template, date) and posting uses idempotency key `recurring:<id>:<date>`. Four concurrent worker connections settling the same occurrence produce one entry. | `Q6` test |
| 7 | Can concurrent requests violate invariants? | No. Every posting is one `BEGIN IMMEDIATE` transaction with a persisted balance check; existing tests cover 3 concurrent writers × 20 entries and 4 same-key writers. | `ledger-service.test.ts`, `Q6` |
| 8 | Can large amounts exceed safe-integer limits? | A single amount is now capped at **10^14 minor units** (`MAX_AMOUNT_MINOR`, error `amount_too_large`), enforced in parsing, journal validation, budgets and goals. Aggregates stay exact below 2^53 ≈ 9.007 × 10^15, i.e. at least 90 maximum-size lines in one account. Beyond that, node:sqlite raises `ERR_OUT_OF_RANGE` instead of rounding, so a failure is loud, never silent. | `Q8` tests |
| 9 | Is currency precision enforced? | Yes: JPY rejects decimals and KWD accepts 3. Cross-currency entries are rejected; other-currency balances appear only in `snapshot.otherCurrencies`, never in base-currency totals. | `Q9` test |
| 10 | Are portfolio values and book net worth distinguished? | Yes. `snapshot.netWorth` is book value from the ledger; `portfolioSummary.marketValue` is a separate off-ledger figure at manual prices, and recording holdings never changes book net worth. | `Q10/Q11` test |
| 11 | Can liabilities be treated as assets? | No sign errors were found in the snapshot, the net-worth series, the forecast baseline (the liquid start excludes cards; liabilities are listed as positive balances) or the city state. A card expense increases the liability, a card payment is a transfer, and a card refund reduces the liability. | `Q1`, `Q2`, `Q10/Q11` |
| 12 | Can imports silently duplicate transactions? | No. A re-import posts 0 rows (fingerprint or external ID plus idempotency key). A row matching an existing manual entry on the same account, date, amount and similar description is flagged as a duplicate and skipped by default. Two genuinely identical rows in one file both post (occurrence counter), which is intended and documented. | `Q12` test |

**Defects fixed in v1.0:**
- Refunds were booked as income (moderate).
- The forecast ignored recurring transfers between liquid and non-liquid accounts, such as SIPs and loan principal, so it overstated projected liquid balance. In the showcase this was about ₹26,000/month (moderate).
- The forecast diluted averages for spaces with less history than the look-back window (minor).
- There was no ceiling on single amounts, so a large SUM crashed instead of returning a total (minor).
- Over-earmarked goals were not reported (minor).

**Remaining notes (by design):**
- Goal earmarks are validated against today's balance, including future-dated entries.
- Archived goals keep their reservations until unarchived and released.
- Several routes pass the server's "today" to `dueOccurrences`, so per-template time zones apply to auto-posting; the API's due list uses the server's local date.

## Disclaimer

Forecasts and AI reports are educational analyses of your own records. They are not predictions, guarantees, or financial, tax or investment advice.
