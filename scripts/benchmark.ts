/**
 * Reproducible performance measurements on synthetic data only.
 *   node scripts/benchmark.ts            → prints a Markdown report
 *   node scripts/benchmark.ts --browser  → also measures the city in headless Chromium
 * Never touches ~/.midas.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { monthOf, todayIn } from '../src/core/dates.ts';
import { monthlyFlows, snapshot } from '../src/db/analytics.ts';
import { commitImport, previewImport } from '../src/db/imports.ts';
import { openSpace } from '../src/db/index.ts';
import { budgetStatus, setBudget } from '../src/db/planning.ts';
import { runScenario } from '../src/db/scenarios.ts';

const browser = process.argv.includes('--browser');
const out: string[] = [];
const log = (s = '') => {
  out.push(s);
  console.log(s);
};

function timeit(fn: () => unknown, runs = 7): number {
  const ts: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    fn();
    ts.push(performance.now() - t);
  }
  ts.sort((a, b) => a - b);
  return ts[Math.floor(ts.length / 2)]!;
}
const ms = (n: number) => (n < 10 ? n.toFixed(2) : n.toFixed(1));

log('## Measured results');
log('');
log(`Machine: ${cpus()[0]?.model ?? 'unknown CPU'} × ${cpus().length}, ${Math.round(totalmem() / 2 ** 30)} GB RAM, ${platform()} ${release()}, Node ${process.versions.node}. Date: ${todayIn()}.`);
log('');
log('Median of 7 runs unless noted. All data synthetic.');
log('');
log('| Dataset (journal entries) | Post throughput | List page (50) | Search | Balances | Snapshot | 12-month cash flow | Budget status | 120-month scenario |');
log('|---|---|---|---|---|---|---|---|---|');

const today = todayIn();
for (const n of [0, 500, 5_000, 50_000]) {
  const dir = mkdtempSync(join(tmpdir(), 'midas-bench-'));
  const s = openSpace(join(dir, 'b.db'), 'INR');
  const bank = s.createAccount({ name: 'Bank', type: 'asset', subtype: 'bank' });
  const card = s.createAccount({ name: 'Card', type: 'liability', subtype: 'credit_card' });
  const sal = s.createAccount({ name: 'Salary', type: 'income' });
  const cats = Array.from({ length: 12 }, (_, i) => s.createAccount({ name: `Cat ${i}`, type: 'expense' }));
  for (const c of cats.slice(0, 6)) setBudget(s, { categoryId: c.id, month: monthOf(today), amount: 1_000_000 });
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const t0 = performance.now();
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(2024, 0, 1) + Math.floor((i / Math.max(n, 1)) * 1000) * 86_400_000).toISOString().slice(0, 10);
    if (i % 25 === 0) s.postOperation({ type: 'income', date: d, description: `Salary ${i}`, amount: 9_000_000, accountId: bank.id, categoryId: sal.id }, { quiet: true });
    else if (i % 11 === 0) s.postOperation({ type: 'transfer', date: d, description: `Card bill ${i}`, amount: 50_000, fromAccountId: bank.id, toAccountId: card.id }, { quiet: true });
    else s.postOperation({ type: 'expense', date: d, description: `Merchant ${i % 97} purchase`, amount: 100 + Math.floor(rnd() * 500_000), accountId: rnd() < 0.5 ? bank.id : card.id, categoryId: cats[i % 12]!.id }, { quiet: true });
  }
  const postSec = (performance.now() - t0) / 1000;
  const tput = n ? `${Math.round(n / postSec).toLocaleString('en')} /s` : '—';
  const list = timeit(() => s.listEntries({ limit: 50 }));
  const search = timeit(() => s.listEntries({ search: 'Merchant 42', limit: 50 }));
  const bal = timeit(() => s.balances());
  const snap = timeit(() => snapshot(s, today));
  const flows = timeit(() => monthlyFlows(s, '2024-01', monthOf(today)));
  const bud = timeit(() => budgetStatus(s, monthOf(today)));
  const scen = timeit(() => runScenario(s, { name: 'b', months: 120, expenseChanges: [{ categoryId: null, changeBp: 500, fromMonthOffset: 0 }] }, { today, emit: false }), 5);
  if (!s.verifyIntegrity().ok) throw new Error('integrity failure during benchmark');
  log(`| ${n.toLocaleString('en')} | ${tput} | ${ms(list)} ms | ${ms(search)} ms | ${ms(bal)} ms | ${ms(snap)} ms | ${ms(flows)} ms | ${ms(bud)} ms | ${ms(scen)} ms |`);
  s.close();
  rmSync(dir, { recursive: true, force: true });
}

// import throughput
{
  const dir = mkdtempSync(join(tmpdir(), 'midas-bench-'));
  const s = openSpace(join(dir, 'i.db'), 'INR');
  const bank = s.createAccount({ name: 'Bank', type: 'asset', subtype: 'bank' });
  const inc = s.createAccount({ name: 'Inc', type: 'income' });
  const exp = s.createAccount({ name: 'Exp', type: 'expense' });
  const rows = ['Date,Description,Amount'];
  for (let i = 0; i < 5000; i++) rows.push(`2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')},Synthetic merchant ${i},${i % 7 === 0 ? '' : '-'}${(100 + (i % 900)).toFixed(2)}`);
  const input = {
    fileName: 'bench.csv',
    text: rows.join('\n'),
    accountId: bank.id,
    mapping: { date: 'Date', description: 'Description', amount: 'Amount', dateFormat: 'YYYY-MM-DD' as const, amountSign: 'positive_is_inflow' as const, decimalSeparator: '.' as const },
    defaultIncomeCategoryId: inc.id,
    defaultExpenseCategoryId: exp.id,
    rules: [],
  };
  let t = performance.now();
  const p = previewImport(s, input);
  const preview = performance.now() - t;
  t = performance.now();
  const c = commitImport(s, input, { confirm: true });
  const commit = performance.now() - t;
  t = performance.now();
  const again = previewImport(s, input);
  const dupPreview = performance.now() - t;
  log('');
  log(`CSV import of 5,000 rows (${(input.text.length / 1024).toFixed(0)} KB): preview ${ms(preview)} ms (${p.summary.ready} ready), commit ${ms(commit)} ms (${c.posted} posted, one transaction), duplicate re-check ${ms(dupPreview)} ms (${again.summary.duplicate} duplicates).`);
  s.close();
  rmSync(dir, { recursive: true, force: true });
}

if (browser) {
  const { chromium } = await import('@playwright/test');
  const data = mkdtempSync(join(tmpdir(), 'midas-bench-web-'));
  const port = 4700 + Math.floor(Math.random() * 250);
  const srv = spawn(process.execPath, ['src/server/main.ts'], { env: { ...process.env, MIDAS_DATA_DIR: data, MIDAS_PORT: String(port), MIDAS_SETUP_CODE: 'BENCH-0000' }, stdio: 'ignore' });
  try {
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    const b = await chromium.launch();
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`${base}/?setup=BENCH-0000`);
    await page.getByTestId('setup-name').fill('Bench');
    await page.getByTestId('passphrase').fill('benchmark only passphrase');
    await page.getByTestId('passphrase2').fill('benchmark only passphrase');
    await page.getByTestId('auth-submit').click();
    await page.getByTestId('city-canvas').waitFor();
    await page.waitForTimeout(1500);
    // cold load with an authenticated session (fresh page)
    const p2 = await ctx.newPage();
    const tl = performance.now();
    await p2.goto(base + '/');
    await p2.getByTestId('networth').waitFor();
    const load = performance.now() - tl;
    const nav = await p2.evaluate(() => {
      const n = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      return { dcl: n.domContentLoadedEventEnd, loadEnd: n.loadEventEnd };
    });
    await p2.close();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Performance.enable');
    const metric = async () => {
      const m = (await cdp.send('Performance.getMetrics')).metrics as { name: string; value: number }[];
      return { task: m.find((x) => x.name === 'TaskDuration')!.value, heap: m.find((x) => x.name === 'JSHeapUsedSize')!.value };
    };
    if (process.argv.includes('--noblur')) await page.addStyleTag({ content: '*{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}' });
    // idle ambient city
    let a = await metric();
    await page.waitForTimeout(10_000);
    let z = await metric();
    const idleCpu = ((z.task - a.task) / 10) * 100;
    // paused
    await page.getByRole('button', { name: /Pause/ }).click();
    a = await metric();
    await page.waitForTimeout(10_000);
    z = await metric();
    const pausedCpu = ((z.task - a.task) / 10) * 100;
    await page.getByRole('button', { name: /Resume/ }).click();
    // busy: dispatch replays of 6 couriers and sample render cost
    await page.evaluate(() => {
      const w = window as unknown as { __midasCity: { frameTimes: number[] } };
      w.__midasCity.frameTimes.length = 0;
    });
    for (let i = 0; i < 6; i++) await page.locator('[aria-label^="Replay courier"]').nth(i).click();
    a = await metric();
    const fps = await page.evaluate(
      () =>
        new Promise<number>((res) => {
          let n = 0;
          const t0 = performance.now();
          const f = () => {
            n++;
            if (performance.now() - t0 < 3000) requestAnimationFrame(f);
            else res(n / ((performance.now() - t0) / 1000));
          };
          requestAnimationFrame(f);
        }),
    );
    z = await metric();
    const busyCpu = ((z.task - a.task) / 3) * 100;
    const frame = await page.evaluate(() => {
      const ft = [...(window as unknown as { __midasCity: { frameTimes: number[] } }).__midasCity.frameTimes].sort((x, y) => x - y);
      return { median: ft[Math.floor(ft.length / 2)] ?? 0, p95: ft[Math.floor(ft.length * 0.95)] ?? 0, n: ft.length };
    });
    log('');
    log('Browser (headless Chromium 1440×900 @2×, showcase data with ~590 entries):');
    log('');
    log(`- Authenticated page load to first figures: ${Math.round(load)} ms (DOMContentLoaded ${Math.round(nav.dcl)} ms, load ${Math.round(nav.loadEnd)} ms).`);
    log(`- City render cost per frame with 6 couriers walking: median ${frame.median.toFixed(2)} ms, p95 ${frame.p95.toFixed(2)} ms (${frame.n} frames); display rate ${fps.toFixed(0)} fps in headless mode.`);
    log(`- Main-thread busy time: ${idleCpu.toFixed(1)}% idle-ambient (≈8 fps), ${pausedCpu.toFixed(2)}% paused, ${busyCpu.toFixed(1)}% while couriers walk.`);
    log(`- JS heap in use: ${(z.heap / 2 ** 20).toFixed(1)} MB.`);
    await b.close();
  } finally {
    srv.kill();
    rmSync(data, { recursive: true, force: true });
  }
}
