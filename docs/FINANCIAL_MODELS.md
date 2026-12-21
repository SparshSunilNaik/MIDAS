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
| Net (month t) | income − expense + shocks − debtPayments |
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

## Disclaimer

Forecasts and AI reports are educational analyses of your own records. They are not predictions, guarantees, or financial, tax or investment advice.
