# Performance

All numbers below were **measured** with `node scripts/benchmark.ts --browser` on synthetic data. They are specific to the machine listed and are not guarantees.

## How to reproduce

```bash
npm run build
node scripts/benchmark.ts            # server-side measurements only
node scripts/benchmark.ts --browser  # also headless-Chromium city measurements
```

The script creates temporary databases (deleted afterwards), posts deterministic synthetic transactions through the normal ledger engine, verifies ledger integrity, and prints a Markdown report.

## Measured results — v1.0.0-rc.1 (verbatim output)

Includes the v1.0 city: lighting model, ambient residents, sky traffic, shooting stars, richer couriers and celebrations (night lighting, clear weather, residents on).

Machine: Apple M4 × 10, 24 GB RAM, darwin 27.2.0, Node 26.15.1. Date: 2026-12-21.

Median of 7 runs unless noted. All data synthetic.

| Dataset (journal entries) | Post throughput | List page (50) | Search | Balances | Snapshot | 12-month cash flow | Budget status | 120-month scenario |
|---|---|---|---|---|---|---|---|---|
| 0 | — | 0.03 ms | 0.04 ms | 0.04 ms | 0.09 ms | 0.05 ms | 0.05 ms | 0.57 ms |
| 500 | 3,815 /s | 0.21 ms | 0.18 ms | 0.15 ms | 0.50 ms | 0.30 ms | 0.18 ms | 2.51 ms |
| 5,000 | 4,082 /s | 0.22 ms | 1.36 ms | 1.24 ms | 11.1 ms | 5.31 ms | 4.23 ms | 20.9 ms |
| 50,000 | 3,987 /s | 0.23 ms | 6.85 ms | 34.8 ms | 136.0 ms | 75.4 ms | 65.7 ms | 305.4 ms |

CSV import of 5,000 rows (208 KB): preview 47.0 ms (5000 ready), commit 839.8 ms (5000 posted, one transaction), duplicate re-check 1699.8 ms (5000 duplicates).

Browser (headless Chromium 1440×900 @2×, showcase data with ~590 entries):

- Authenticated page load to first figures: 109 ms (DOMContentLoaded 41 ms, load 41 ms).
- City render cost per frame with 6 couriers walking: median 1.10 ms, p95 1.60 ms (196 frames); display rate 60 fps in headless mode.
- Main-thread busy time: 3.1% idle-ambient (≈8 fps), 0.10% paused, 14.6% while couriers walk.
- JS heap in use: 6.0 MB.

### Before / after (same harness, same machine)

| City metric | v0.9.0 | v1.0.0-rc.1 |
|---|---|---|
| Render cost per frame, 6 couriers (median) | 1.20 ms | 1.10 ms |
| Main-thread busy, idle ambient | 4.3 % | 3.1 % |
| Main-thread busy, paused | 0.18 % | 0.10 % |
| Main-thread busy, couriers walking | 17.2 % | 14.6 % |

The first v1.0 build measured 2.2 ms/frame and 6.4 % idle because the sky gradient, stars and planet were recomposed every frame; caching the composed sky per lighting state (`CityEngine.skyLayer`) brought it below the v0.9 figures. Server-side numbers are within run-to-run variance of v0.9 (the per-line amount ceiling adds one comparison).

The static showcase (`npm run build:showcase`, measured by its own test suite): ~768 KB on disk (~442 KB JS, ≈128 KB gzip, plus fonts), first figures in ≈104 ms from a local static server.

### v0.9.0 baseline (for comparison)

Machine: Apple M4 × 10, 24 GB RAM, darwin 27.2.0, Node 26.15.1. Date: 2026-12-21.

Median of 7 runs unless noted. All data synthetic.

| Dataset (journal entries) | Post throughput | List page (50) | Search | Balances | Snapshot | 12-month cash flow | Budget status | 120-month scenario |
|---|---|---|---|---|---|---|---|---|
| 0 | — | 0.03 ms | 0.04 ms | 0.03 ms | 0.09 ms | 0.05 ms | 0.05 ms | 0.48 ms |
| 500 | 4,614 /s | 0.20 ms | 0.17 ms | 0.14 ms | 0.50 ms | 0.28 ms | 0.17 ms | 2.15 ms |
| 5,000 | 4,640 /s | 0.21 ms | 1.29 ms | 1.20 ms | 10.4 ms | 5.03 ms | 3.98 ms | 19.5 ms |
| 50,000 | 4,444 /s | 0.21 ms | 6.48 ms | 31.7 ms | 137.4 ms | 68.9 ms | 52.4 ms | 245.5 ms |

CSV import of 5,000 rows (208 KB): preview 35.4 ms (5000 ready), commit 765.3 ms (5000 posted, one transaction), duplicate re-check 1594.4 ms (5000 duplicates).

Browser (headless Chromium 1440×900 @2×, showcase data with ~590 entries):

- Authenticated page load to first figures: 104 ms (DOMContentLoaded 35 ms, load 35 ms).
- City render cost per frame with 6 couriers walking: median 1.20 ms, p95 1.40 ms (196 frames); display rate 60 fps in headless mode.
- Main-thread busy time: 4.3% idle-ambient (≈8 fps), 0.18% paused, 17.2% while couriers walk.
- JS heap in use: 6.3 MB.

## Interpretation

- **Posting** (~4,400–4,600 entries/s) includes validation, line inserts, the persisted balance re-check, a domain event and an audit record, each in its own transaction (the benchmark posts without idempotency keys; a key adds one indexed lookup and insert). Bulk imports wrap all rows in one transaction.
- **The ledger list is paginated** (50 rows), so its latency stays flat as the dataset grows. Snapshot, balances, cash flow and budget status scan journal lines and grow roughly linearly. At 50,000 entries, snapshot + 12-month cash flow + budget status together take about 0.26 s (the City overview endpoint runs these plus smaller queries; the endpoint itself was not timed separately).
- **The 120-month scenario** time includes building the baseline from history (trailing averages and standard deviation), which dominates at large sizes.
- **Duplicate re-check** is the slowest import path: about 0.3 ms per row against an existing ledger, because each row is compared with existing entries on the same account and date. The 20,000-row import limit bounds this.
- **City:**
  - Drawing a frame costs about 1 ms of JavaScript.
  - Idle main-thread time comes mostly from rasterising and compositing the canvas. Rendering at CSS resolution instead of device resolution reduced idle busy time from 8.8% to 4.3% in the same harness.
  - A paused or hidden city stops its loop (~0.2%).

## Caveats

- Headless Chromium rasterises in **software**; a desktop browser with GPU compositing should spend less main-thread time. This was not measured in a headed browser.
- Single-run medians on one machine; expect variance, especially on lower-power laptops and Windows.
- Memory was measured only as JS heap in the browser; server RSS was not measured.
- Windows and Linux performance was not measured (CI runs tests there, not benchmarks).

## Design choices that matter

- Pagination and filtered SQL for the ledger; no table renders more than 500 rows.
- Bounded city animation: at most 7 live agents and a queue of 40; historical transactions are never rendered as sprites.
- Static canvas layers, an 8 fps idle cadence, a stopped loop when paused, hidden or in reduced motion, and overlay DOM updates only on change.
- Lazy-loaded pages; the main JS bundle is ~315 KB (≈100 KB gzip) and each page chunk is 3–8 KB gzip (`npm run build` output at the time of writing).
