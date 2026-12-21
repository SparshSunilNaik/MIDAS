/**
 * Capture screenshots of MIDAS against an isolated, synthetic-only data directory.
 *   node scripts/screenshots.ts [outDir] [--only=city,ledger] [--mobile]
 * Never touches ~/.midas. Uses the Playwright Chromium already installed for tests.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';

const args = process.argv.slice(2);
const out = resolve(args.find((a) => !a.startsWith('--')) ?? 'docs/screenshots');
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const port = Number(process.env.SHOT_PORT) || 4700 + Math.floor(Math.random() * 250);
const base = `http://127.0.0.1:${port}`;
const data = mkdtempSync(join(tmpdir(), 'midas-shots-'));
mkdirSync(out, { recursive: true });

const server = spawn(process.execPath, ['src/server/main.ts'], {
  env: { ...process.env, MIDAS_DATA_DIR: data, MIDAS_PORT: String(port), MIDAS_SETUP_CODE: 'SHOTS-0000' },
  stdio: ['ignore', 'pipe', 'inherit'],
});

async function waitUp() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}

async function settle(page: Page, ms = 900) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(ms);
}

const want = (n: string) => !only || only.includes(n);

try {
  await waitUp();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1512, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  page.on('console', (m) => m.type() === 'error' && console.error('[console]', m.text()));
  await page.goto(`${base}/?setup=SHOTS-0000`);
  if (want('auth')) {
    await settle(page, 1200);
    await page.screenshot({ path: join(out, 'onboarding.png') });
  }
  await page.getByTestId('setup-name').fill('Demo Owner');
  await page.getByTestId('passphrase').fill('synthetic showcase only');
  await page.getByTestId('passphrase2').fill('synthetic showcase only');
  await page.getByTestId('auth-submit').click();
  await page.getByTestId('city-canvas').waitFor();
  await settle(page, 1500);
  if (want('city')) await page.screenshot({ path: join(out, 'city.png') });
  if (want('journey') || want('inspector')) {
    await page.getByTestId('composer-amount').fill('1240.00');
    await page.getByTestId('composer-desc').fill('Dinner — Neon Noodle Bar');
    await page.getByTestId('composer-submit').click();
    await page.waitForTimeout(1400);
    await page.screenshot({ path: join(out, 'journey.png') });
    if (want('inspector')) {
      await page.getByTestId('agent-tag').first().click({ force: true });
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(out, 'courier-inspector.png') });
    }
    await page.waitForTimeout(3500);
  }
  const city = async () => {
    await page.goto(base + '/');
    await page.getByTestId('city-canvas').waitFor();
    await settle(page, 1200);
  };
  const setCity = (expr: string) => page.evaluate(expr);
  if (want('day')) {
    await city();
    await setCity("window.__midasCity.setLighting('day')");
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(out, 'city-day.png') });
    await setCity("window.__midasCity.setLighting('night')");
  }
  if (want('dusk')) {
    await city();
    await setCity("(() => { const e = window.__midasCity; e.lighting = 'cycle'; e.t = (18.6 - 18) / 24 * 240000; e.kick(); })()");
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(out, 'city-dusk.png') });
    await setCity("window.__midasCity.setLighting('night')");
  }
  if (want('rain')) {
    await city();
    await setCity("window.__midasCity.setWeather('rain')");
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(out, 'city-rain.png') });
    await setCity("window.__midasCity.setWeather('clear')");
  }
  if (want('garden')) {
    await city();
    await page.getByTestId('goto-building').selectOption('savings');
    await page.waitForTimeout(1200);
    await setCity("window.__midasCity.select({ kind: 'goal', index: 2 })");
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(out, 'garden.png') });
  }
  if (want('observe')) {
    await city();
    await page.keyboard.press('o');
    await page.waitForTimeout(1200);
    await page.screenshot({ path: join(out, 'observe.png') });
    await page.keyboard.press('Escape');
  }
  if (want('privacy')) {
    await city();
    await page.keyboard.press('p');
    await page.waitForTimeout(700);
    await page.screenshot({ path: join(out, 'privacy.png') });
    await page.keyboard.press('p');
  }
  for (const [name, path] of [
    ['ledger', '/ledger'],
    ['budgets', '/budgets'],
    ['goals', '/goals'],
    ['forecasts', '/forecasts'],
    ['portfolio', '/portfolio'],
    ['council', '/council'],
    ['reports', '/reports'],
    ['import', '/import'],
    ['settings', '/settings'],
  ] as const) {
    if (!want(name)) continue;
    await page.goto(base + path);
    await settle(page);
    await page.screenshot({ path: join(out, `${name}.png`), fullPage: true });
  }
  if (want('entry')) {
    await page.goto(`${base}/ledger`);
    await settle(page);
    await page.locator('tr.clickable').first().click();
    await settle(page, 600);
    await page.screenshot({ path: join(out, 'entry.png') });
  }
  if (want('compare')) {
    await page.goto(base + '/forecasts');
    await settle(page);
    await page.getByTestId('compare-tab').click();
    await page.getByTestId('compare-run').click();
    await settle(page, 900);
    await page.screenshot({ path: join(out, 'forecast-compare.png'), fullPage: true });
  }
  if (want('empty')) {
    await page.goto(base + '/settings');
    await settle(page);
    await page.getByTestId('space-name').fill('My Finances');
    await page.getByTestId('space-create').click();
    await page.waitForURL(/ledger/);
    await settle(page);
    await page.screenshot({ path: join(out, 'empty-ledger.png') });
    await page.goto(base + '/');
    await settle(page, 1500);
    await page.screenshot({ path: join(out, 'empty-city.png') });
  }
  if (want('mobile')) {
    const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, storageState: await ctx.storageState() });
    const mp = await m.newPage();
    await mp.goto(base + '/');
    await settle(mp, 1500);
    await mp.screenshot({ path: join(out, 'mobile-city.png') });
    await mp.goto(base + '/ledger');
    await settle(mp);
    await mp.screenshot({ path: join(out, 'mobile-ledger.png') });
    await m.close();
  }
  await browser.close();
  console.log('screenshots written to', out);
} finally {
  server.kill('SIGTERM');
  rmSync(data, { recursive: true, force: true });
}
