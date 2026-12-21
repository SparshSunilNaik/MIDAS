# MIDAS Showcase — static, fictional, shareable

The showcase is a separate static build of MIDAS that anyone can open in a browser without installing anything. It runs the **real** city renderer, design system, double-entry rules and forecast engine against a **fictional** dataset, entirely in the browser.

It is a demonstration, not an accounting tool: nothing persists and nothing leaves the page.

## Guarantees

| Guarantee | How it is enforced |
|---|---|
| Fictional data only | The dataset is generated from the synthetic showcase seed (`src/db/showcase.ts`: persona "Ada Lumen (fictional)", city "Aurelia", made-up merchants). It never reads `~/.midas` or any MIDAS database. |
| No backend | The page makes no `fetch`/XHR calls. Its Content-Security-Policy sets `connect-src 'none'`. The browser test fails if any request outside `/MIDAS/` or to `/api/` is made. |
| No network | Fonts and code are bundled; there are no third-party origins. |
| No storage | Demo state lives in memory only. Reload or **Reset demo** restores the seed. No cookies (asserted in tests), no localStorage. |
| No AI calls | The "Sample AI Council report" is a static deterministic report produced at build time by the model-free MIDAS Analyst and labelled as a demonstration. |
| Honest labelling | A persistent banner reads "MIDAS Showcase — fictional demonstration. Nothing is saved or sent; no bank connections." Couriers and toasts are labelled "Demo"; the scenario is labelled "Hypothetical · not a prediction". |

## What you can do in it

- Watch Aurelia: the same skyline, couriers, reflections and lighting as the local app.
- Record **fictional** expenses, income, refunds and transfers. They are validated with the real `operationToDraft` + `validateDraft` rules. A courier waits, then delivers. Invalid input shows "!" and an error, and changes nothing.
- Inspect the double-entry lines of any demo entry (debits = credits).
- See the budgets, Savings Garden progress and 12-month cash flow update.
- Try a what-if: rent change, months without income, and a one-time expense. It is computed with the real `runForecast` engine against a 6-month fictional baseline.
- Read a sample AI Council report.

## Build, preview, test

```bash
npm run build:showcase     # regenerate fictional data, then build → web/dist-showcase/
npm run preview:showcase   # serve it at http://127.0.0.1:4870/MIDAS/ (same subpath as GitHub Pages)
npm run test:showcase      # Playwright (Chromium + WebKit) against the static build
```

The build uses relative asset paths (`base: './'`), so the same output works under `/MIDAS/` on GitHub Pages, at a domain root, or opened via any static host.

Development with hot reload: `npx vite --config web/vite.showcase.config.ts` (port 5174).

### How the data is generated

`scripts/build-showcase-data.ts` seeds a throwaway SQLite database in the OS temp folder with the real showcase seed for today's date (or a date passed as the first argument). It then extracts a compact JSON (about 47 KB) into `web/showcase/src/data.generated.json` and deletes the temp database. The JSON is committed so `vite dev` works without a build step. It contains only synthetic records.

## Publishing on GitHub Pages (owner action — not done automatically)

The workflow `.github/workflows/pages.yml` never runs on push. To publish:

1. On GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. **Actions → "Publish fictional showcase (manual)" → Run workflow**, and type `publish-fictional-showcase` in the confirmation field.
3. The workflow builds, verifies (no `/api/` in the bundle, fictional banner present, browser test passes) and deploys.
4. The site appears at `https://sparshsunilnaik.github.io/MIDAS/`.

Equivalent CLI: `gh workflow run pages.yml -f confirm=publish-fictional-showcase` (after step 1).

To unpublish: Settings → Pages → Unpublish site (or disable Pages).

## Limitations

- The demo ledger is a simplified in-memory model: entries are dated "today". There are no reversals, imports, recurring settlement or reconciliation; those exist only in the real app.
- Forecasts use the static fictional baseline plus any demo changes to liquid balance.
- On narrow screens the showcase renders the city at 1× zoom so the whole waterfront fits. This is done in the showcase's own `ShowcaseEngine` subclass.
- The bundle is about 440 KB of JavaScript (about 128 KB gzipped) plus about 140 KB of fonts.
