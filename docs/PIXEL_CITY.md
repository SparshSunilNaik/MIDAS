# MIDAS City

The city is an alternative interface to the ledger. It is drawn with Canvas 2D from **original** pixel art: hand-authored character grids in `web/src/city/sprites.ts` and procedurally painted buildings in `web/src/city/world.ts`. No third-party sprites or asset packs are used.

## Districts

Nine buildings stand along one boulevard above a reflecting canal (world: 1024 × 320 pixels). Account-to-district mapping lives in `districtForAccount` (`src/core/city.ts`).

| Building | Represents | Data-driven visual (`web/src/city/state.ts`) |
|---|---|---|
| Income Tower | income categories | lit floors = this month's income ÷ 6-month average (capped at 120%) |
| Treasury | cash, bank, wallet and savings accounts | gold-bar tiers 0–5 from liquid runway (liquid ÷ average monthly spending: <1, <3, <6, <12, ≥12 months) |
| Expense Market | expense categories | 4 stalls with budget lamps; shape and colour encode status (● ok, ▲ warning, ! over) |
| Debt Office | liabilities | paperwork stack tier from liabilities ÷ average income |
| Ledger Archive | equity, journal history, audit | bookshelf density from the event count |
| Savings Garden | savings goals | one tree per goal (up to 4), stage = stored goal progress |
| Investment Observatory | investment-subtype accounts, portfolio | window chart trend from unrealized gain |
| Forecast Spire | scenarios | trend glyph from the net cash flow of the last 3 complete months |
| AI Council | AI analysis | 4 role figures (Strategist, Accountant, Auditor, Forecaster) |

The renderer only draws the `CityState` it is given. It never computes or stores balances.

## Agents

Six agent types are hand-authored as 12 × 14 sprites, each with a distinct silhouette. Poses are walk (4-frame cycle), stand, jump (celebration) and hover, mirrored for facing. All poses are pre-rendered into one atlas.

| Agent | Carries |
|---|---|
| Gold courier | income, expenses, transfers, borrowing and repayments |
| Blue archivist | opening balances, reversals, decided proposals, import rollbacks |
| Green gardener | goal earmarks, releases and completions |
| Violet analyst | scenario runs |
| Amber inspector | budget alerts, imports, reconciliation updates |
| Silver researcher (hovers) | AI reports and proposals |

`journeyForEvent` (`src/core/city.ts`) maps each persisted event type to an agent, origin district, destination district and parcel colour. Unit tests cover the main routes.

## Truthful event model

1. **Pending.** The composer dispatches a courier *before* the request. It waits at the origin with a "…" bubble, and its tag reads "Awaiting ledger…".
2. **Committed.** Only after the API returns the committed entry and event does `confirm()` start the journey: down to the boulevard, along it, up to the destination door, then a delivery jump with a ✓ and sparkles.
3. **Failed.** `fail()` stops the courier, shows "!" and "Not recorded", and sends it back. The UI says "Nothing was posted".
4. **Replays** are started from the activity list or the entry drawer. They are labelled "Replay · …" with a dashed tag and make **no API calls**. Reloading the page never reposts anything.
5. **External events** (imports, recurring auto-post, MCP proposals, other tabs) arrive through the event poller and are animated once per event ID.

Showcase data is labelled "Showcase · fictional data" on the city page.

## Interaction

- **Navigation:** pan by dragging or with horizontal wheel/trackpad; zoom with ctrl/⌘ + wheel or the +/− buttons (integer zoom keeps pixels crisp); reset view.
- **Inspection:** select a building or agent by clicking, or with the keyboard through the overlay label buttons. The Inspector shows account balances, budget bars or goal progress for buildings. For agents it shows the route, status, event ID and an **Open journal entry** button. You can follow an agent.
- **Animation controls:** pause and resume; speed 0.5×, 1×, 2× or 4×.
- **Activity list:** recent courier activity, each with a ↻ replay button.

## Accessibility

- Building names and agent tags are real DOM `<button>`s positioned over the canvas, with descriptive `aria-label`s that include the key figures. The canvas itself is `aria-hidden`.
- Status is never colour-only: budget lamps use different shapes, and tags use text.
- **Reduced motion** (system preference or Settings): couriers appear at their destination with a static ✓ marker for about 2.6 s, ambient animation stops, and frames are drawn on demand only. All confirmations also appear as text toasts with links to the entry.
- The whole finance workflow is usable without watching the city.

## Performance design

- Static layers are rendered once: sky with stars and the ringed planet, two parallax skylines, the ground, and buildings, which are repainted only when the state changes. A pre-darkened reflection source is also built once.
- Each frame composes a 1024 × 320 world buffer at 1× and blits it with nearest-neighbour scaling. The canvas backing store is at **CSS resolution**, not device-pixel ratio.
- Frame scheduling:
  - display rate while agents move or the camera animates
  - about 8 fps for the idle ambient city
  - no loop at all when paused, the tab is hidden or reduced motion is on
- At most 7 live agents. Further non-pending journeys wait in a queue bounded at 40, oldest dropped. Historical transactions never become live sprites.
- The DOM overlay is updated only when the camera or agents moved.

Measured costs are in [PERFORMANCE.md](PERFORMANCE.md).
