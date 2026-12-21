/**
 * Regenerate README media from the synthetic showcase (never real data):
 *   node scripts/capture-readme.ts
 * Writes docs/screenshots/*.jpg and docs/media/courier-journey.gif. Requires ffmpeg on PATH for the GIF.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';

const shots = resolve('docs/screenshots');
const media = resolve('docs/media');
mkdirSync(shots, { recursive: true });
mkdirSync(media, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'midas-readme-'));
const raw = mkdtempSync(join(tmpdir(), 'midas-readme-raw-'));
const port = 4700 + Math.floor(Math.random() * 250);
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['src/server/main.ts'], { env: { ...process.env, MIDAS_DATA_DIR: data, MIDAS_PORT: String(port), MIDAS_SETUP_CODE: 'README-0000' }, stdio: 'ignore' });

function toJpeg(src: string, name: string, width = 1600) {
  const out = join(shots, `${name}.jpg`);
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-vf', `scale=${width}:-1:flags=lanczos`, '-q:v', '3', out]);
  if (r.status !== 0) throw new Error(`ffmpeg failed for ${name}: ${r.stderr}`);
}

async function settle(p: Page, ms = 1000) {
  await p.waitForLoadState('networkidle').catch(() => {});
  await p.waitForTimeout(ms);
}

try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1512, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(`${base}/?setup=README-0000`);
  await settle(page, 1200);
  await page.screenshot({ path: join(raw, 'onboarding.png') });
  toJpeg(join(raw, 'onboarding.png'), 'onboarding');
  await page.getByTestId('setup-name').fill('Demo');
  await page.getByTestId('passphrase').fill('synthetic showcase only');
  await page.getByTestId('passphrase2').fill('synthetic showcase only');
  await page.getByTestId('auth-submit').click();
  await page.getByTestId('city-canvas').waitFor();
  await settle(page, 1500);
  await page.screenshot({ path: join(raw, 'city.png') });
  toJpeg(join(raw, 'city.png'), 'city');

  // a courier journey, mid-walk
  await page.getByTestId('composer-amount').fill('1240.00');
  await page.getByTestId('composer-account').selectOption({ label: 'Nimbus Credit Card' });
  await page.getByTestId('composer-counter').selectOption({ label: 'Dining' });
  await page.getByTestId('composer-desc').fill('Dinner — Neon Noodle Bar');
  await page.getByTestId('composer-submit').click();
  await page.waitForTimeout(1800);
  await page.screenshot({ path: join(raw, 'journey.png') });
  toJpeg(join(raw, 'journey.png'), 'courier-journey');
  await page.waitForTimeout(4000);

  // v1.0 city views
  await page.goto(base + '/');
  await page.getByTestId('city-canvas').waitFor();
  await settle(page, 1500);
  await page.evaluate("window.__midasCity.setLighting('day')");
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(raw, 'city-day.png') });
  toJpeg(join(raw, 'city-day.png'), 'city-day');
  await page.evaluate("(() => { const e = window.__midasCity; e.lighting = 'cycle'; e.t = (18.6 - 18) / 24 * 240000; e.kick(); })()");
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(raw, 'city-dusk.png') });
  toJpeg(join(raw, 'city-dusk.png'), 'city-dusk');
  await page.evaluate("window.__midasCity.setLighting('night')");
  await page.getByTestId('goto-building').selectOption('savings');
  await page.waitForTimeout(1200);
  await page.evaluate("window.__midasCity.select({ kind: 'goal', index: 2 })");
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(raw, 'garden.png') });
  toJpeg(join(raw, 'garden.png'), 'savings-garden');
  await page.evaluate("window.__midasCity.select(null)");
  await page.evaluate("window.__midasCity.resetView()");
  await page.keyboard.press('o');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(raw, 'observe.png') });
  toJpeg(join(raw, 'observe.png'), 'observation-mode');
  await page.keyboard.press('Escape');

  const pages: [string, string, boolean][] = [
    ['ledger', '/ledger', false],
    ['budgets', '/budgets', false],
    ['goals', '/goals', false],
    ['forecasts', '/forecasts', false],
    ['portfolio', '/portfolio', false],
    ['council', '/council', false],
    ['reports', '/reports', false],
    ['import', '/import', false],
  ];
  for (const [name, path] of pages) {
    await page.goto(base + path);
    await settle(page);
    if (name === 'forecasts') {
      await page.getByTestId('scenario-run').click().catch(() => {});
      await settle(page, 800);
    }
    await page.screenshot({ path: join(raw, `${name}.png`) });
    toJpeg(join(raw, `${name}.png`), name);
  }
  await page.goto(base + '/ledger');
  await settle(page);
  await page.getByTestId('ledger-row').nth(1).click();
  await settle(page, 700);
  await page.screenshot({ path: join(raw, 'entry.png') });
  toJpeg(join(raw, 'entry.png'), 'journal-entry');

  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, storageState: await ctx.storageState() });
  const mp = await m.newPage();
  await mp.goto(base + '/');
  await settle(mp, 1500);
  await mp.screenshot({ path: join(raw, 'mobile.png') });
  toJpeg(join(raw, 'mobile.png'), 'mobile', 600);
  await m.close();

  // static showcase (requires `npm run build:showcase` beforehand)
  if (existsSync('web/dist-showcase/index.html')) {
    const sport = port + 300;
    const st = spawn(process.execPath, ['scripts/serve-static.ts', 'web/dist-showcase', '--base=/MIDAS/', `--port=${sport}`], { stdio: 'ignore' });
    try {
      await new Promise((r) => setTimeout(r, 700));
      const sc = await browser.newContext({ viewport: { width: 1512, height: 900 }, deviceScaleFactor: 2 });
      const sp = await sc.newPage();
      await sp.goto(`http://127.0.0.1:${sport}/MIDAS/`);
      await settle(sp, 1800);
      await sp.screenshot({ path: join(raw, 'showcase.png') });
      toJpeg(join(raw, 'showcase.png'), 'static-showcase');
      await sc.close();
    } finally {
      st.kill();
    }
  }

  // animated GIF: income courier from the Income Tower to the Treasury (wide shot, 1×)
  const g = await browser.newContext({ viewport: { width: 960, height: 620 }, deviceScaleFactor: 1, storageState: await ctx.storageState() });
  const gp = await g.newPage();
  await gp.goto(base + '/');
  await settle(gp, 1500);
  const frames = join(raw, 'frames');
  mkdirSync(frames);
  // collapse the HUD composer so the skyline is unobstructed, then record via the Record dialog
  await gp.getByRole('button', { name: 'Collapse courier dispatch' }).click();
  await gp.getByTestId('record-btn').click();
  const dlg = gp.getByRole('dialog', { name: 'Record a transaction' });
  await dlg.getByTestId('composer-amount').fill('860.00');
  await dlg.getByTestId('composer-account').selectOption({ label: 'Meridian Current' });
  await dlg.getByTestId('composer-counter').selectOption({ label: 'Groceries' });
  await dlg.getByTestId('composer-desc').fill('Nimbus Grocers');
  await dlg.getByTestId('composer-submit').click();
  // cinematic framing: hide HUD chrome, zoom on the Treasury → Expense Market route
  await gp.addStyleTag({ content: '.hud, .toasts, .topbar, .bldg-label { display: none !important; }' });
  await gp.evaluate(() => {
    const e = (window as unknown as { __midasCity: { zoomBy: (d: 1 | -1) => void; focusX: (x: number, smooth?: boolean) => void } }).__midasCity;
    e.zoomBy(1);
    e.focusX(232, false);
  });
  const vp = gp.viewportSize()!;
  const clip = { x: 0, y: vp.height - 400, width: vp.width, height: 360 };
  const t0 = Date.now();
  let i = 0;
  while (Date.now() - t0 < 5200) {
    await gp.screenshot({ path: join(frames, `f${String(i++).padStart(4, '0')}.png`), clip });
  }
  const fps = Math.round(i / 5.2);
  const gif = join(media, 'courier-journey.gif');
  const r = spawnSync('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-framerate',
    String(fps),
    '-i',
    join(frames, 'f%04d.png'),
    '-vf',
    'scale=960:-1:flags=neighbor,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
    '-loop',
    '0',
    gif,
  ]);
  if (r.status !== 0) console.error('GIF failed:', String(r.stderr));
  console.log(`GIF: ${i} frames at ~${fps} fps`);
  await g.close();
  await browser.close();
  console.log('README media written:', readdirSync(shots).join(', '));
} finally {
  server.kill();
  rmSync(data, { recursive: true, force: true });
  rmSync(raw, { recursive: true, force: true });
}
