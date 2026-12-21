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

## Living city (v1.0)

Everything in this section is **scenery**. None of it represents a financial event, and none of it can create one.

| Feature | Where | Behaviour |
|---|---|---|
| Lighting | Atmosphere menu → Lighting (`setLighting`) | **Night (classic)** is the default and the approved look. **Day**, **Local time** (follows the computer clock; dawn ≈ 05:00–07:00, dusk ≈ 17:30–20:00) and **Cinematic cycle** (a full day in four minutes of animation time) are optional. Implemented as interpolated keyframes in `skyAt(hour)` (`web/src/city/world.ts`): sky gradient, star and planet opacity, window/lamp intensity, a colour grade over buildings, and water colour. |
| Weather | Atmosphere → Rain | 150 bounded rain streaks plus ripples on the water; slightly dims the scene. Static in reduced motion. |
| Sky life | Atmosphere → Sky traffic… | Air traffic lanes, twinkling stars, an occasional shooting star (every 18–48 s of animation time, night only). |
| Residents | Atmosphere → Ambient residents | Up to **four** muted citizens (`citizen1–3` sprites, dim visors, no parcels, no amount tags) wander between doors, visit the market and rest at the waterfront. Selecting one shows “Scenery · no financial meaning”. Frozen in reduced motion. |

Preferences are stored **per space** in the space's `meta` table (`city_prefs`) through `GET/PUT /api/city`, so the showcase and each personal city keep their own lighting. The city name is also per space.

## Couriers and celebrations

Each courier type has a fictional persona (`web/src/city/personas.ts`) — Oro (gold courier), Bram (blue archivist), Fern (green gardener), Vela (violet analyst), Ash (amber inspector), Quill (silver researcher) — and its own cargo silhouette: box, scroll, seed pouch, orb, clipboard, folio. While waiting for the ledger they tap a foot with a “…” bubble; on failure they set the parcel down undelivered and show “!”.

Arrival effects come from `Journey.celebrate`, which `journeyForEvent` derives **only from the persisted event type and payload**:

| Event | Effect |
|---|---|
| `entry.posted` / `recurring.posted` | gold sparkle |
| `goal.contributed` with a stage change (`stageFrom ≠ stageTo`) | blossoms rise |
| `goal.completed` | gold pennant is planted |
| `ai.report` (completed) | researcher holds up the report · failed report → “!” alert |
| `scenario.run` | violet orbit ring |
| `reconcile.updated` with `status: reconciled` | inspector's ✓ badge (cleared-only updates: no celebration) |
| `import.committed` | crates stacked beside the inspector |
| `backup.created` | archivist seals a vault |
| `budget.alert` | amber “!” — an alert, never a celebration |

The inspector shows the persona, status, origin → destination, the event id, the journal entry link, and **earlier deliveries**: the real recorded events of that courier type from the activity feed. Personas are decorative; financial facts come only from events.

## Savings Garden

Each goal gets a plot whose art follows its theme (`goal.theme`, default `auto` = inferred from the name): **shield** protective oak, **travel** lantern tree (paper plane when complete), **tech** crystal plant, **home** a little house built course by course (foundation → frame → walls → roof → lit window), **bloom** blossom tree. Growth stage comes from stored progress (seed < 10 % ≤ sprout < 35 % ≤ young < 70 % ≤ mature < 100 % ≤ complete); completed plots get a pennant and flowers. Plots are clickable (and selectable from the Savings Garden inspector); the goal inspector shows target, allocated, remaining, progress, deadline, earmarked account and the latest contributions.

## Observation and privacy modes

- **Observation mode** (`O`, or ◱ Observe): hides the navigation and financial panels and gives the whole screen to the city, with a floating toolbar (zoom, reset, pause, speed, go to building, atmosphere, privacy, follow newest courier, fullscreen, exit). `Esc` returns.
- **Privacy mode** (`P`, or the eye in the top bar): masks every amount rendered through the shared formatter (`₹•••••`), courier amount tags, activity titles and account names in the city inspectors. It is a display mask only — data is unchanged.

## Truthful event model

1. **Pending.** The composer dispatches a courier *before* the request. It waits at the origin with a "…" bubble, and its tag reads "Awaiting ledger…".
2. **Committed.** Only after the API returns the committed entry and event does `confirm()` start the journey: down to the boulevard, along it, up to the destination door, then a delivery jump with a ✓ and sparkles.
3. **Failed.** `fail()` stops the courier, shows "!" and "Not recorded", and sends it back. The UI says "Nothing was posted".
4. **Replays** are started from the activity list or the entry drawer. They are labelled "Replay · …" with a dashed tag and make **no API calls**. Reloading the page never reposts anything.
5. **External events** (imports, recurring auto-post, MCP proposals, other tabs) arrive through the event poller and are animated once per event ID.

Showcase data is labelled "Showcase · fictional data" on the city page.

## Interaction (additions)

The bottom toolbar also has **Go to…** (keyboard-accessible list of all nine buildings — useful when panels cover part of the skyline). Both city panels — *Dispatch a courier* and *Activity/Inspector* — collapse independently and remember their state.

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
