/** The static showcase must work with no backend, no network and only fictional data. */
import { expect, type Page, test } from '@playwright/test';

/** "₹11,17,553.03" / "−₹1,240.00" / "+₹…" → integer minor units (INR has 2 decimals). */
function minor(text: string): number {
  const neg = /[−-]/.test(text.trim()[0] ?? '');
  const digits = text.replace(/[^\d]/g, '');
  return (neg ? -1 : 1) * Number(digits);
}

async function open(page: Page) {
  const bad: string[] = [];
  const errors: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.includes('/api/') || u.hostname !== '127.0.0.1' || !u.pathname.startsWith('/MIDAS/')) bad.push(r.url());
  });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.getByTestId('city-canvas')).toBeVisible();
  return { bad, errors };
}

test('loads under /MIDAS/ with no API or external requests and no errors', async ({ page }) => {
  const { bad, errors } = await open(page);
  await expect(page.getByText('MIDAS Showcase', { exact: true })).toBeVisible();
  await expect(page.getByText('fictional demonstration', { exact: false }).first()).toBeVisible();
  await expect(page.locator('h1')).toContainText('Aurelia');
  // the city actually drew something (non-uniform pixels)
  const colours = () =>
    page.getByTestId('city-canvas').evaluate((c: HTMLCanvasElement) => {
      const ctx = c.getContext('2d');
      if (!ctx || c.height < 2) return 0;
      const d = ctx.getImageData(0, Math.floor(c.height * 0.75), c.width, 1).data;
      const set = new Set<number>();
      for (let i = 0; i < d.length; i += 8) set.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
      return set.size;
    });
  await expect.poll(colours, { timeout: 5000 }).toBeGreaterThan(5);
  await page.waitForTimeout(800);
  expect(bad).toEqual([]);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe('');
});

test('a demo expense: courier waits, then delivers; figures change by the exact amount', async ({ page }) => {
  const { bad } = await open(page);
  const nw0 = minor(await page.getByTestId('networth').innerText());
  const out0 = minor(await page.getByTestId('month-out').innerText());
  await page.getByTestId('demo-amount').fill('1,240.50');
  await page.getByTestId('demo-desc').fill('Dinner — Neon Noodle Bar');
  await page.getByTestId('demo-submit').click();
  await expect(page.locator('[data-testid="agent-tag"][data-phase="waiting"]')).toHaveCount(1);
  await expect(page.getByText('Demo expense recorded')).toBeVisible();
  await expect(page.locator('[data-testid="agent-tag"][data-phase="waiting"]')).toHaveCount(0);
  expect(minor(await page.getByTestId('networth').innerText())).toBe(nw0 - 124_050);
  expect(minor(await page.getByTestId('month-out').innerText())).toBe(out0 - 124_050); // shown as −₹…
  await expect(page.getByTestId('activity')).toContainText('Dinner — Neon Noodle Bar');
  // inspect the double-entry lines of the demo entry
  await page.getByTestId('activity').getByText('Dinner — Neon Noodle Bar').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('✓ balanced');
  await expect(dialog).toContainText('₹1,240.50');
  await page.keyboard.press('Escape');
  expect(bad).toEqual([]);
});

test('a transfer changes no net worth; a refund reduces spending', async ({ page }) => {
  await open(page);
  const nw0 = minor(await page.getByTestId('networth').innerText());
  const out0 = minor(await page.getByTestId('month-out').innerText());
  await page.getByRole('tab', { name: 'Transfer' }).click();
  await page.getByTestId('demo-amount').fill('5000');
  await page.getByTestId('demo-desc').fill('Move to savings');
  await page.getByTestId('demo-submit').click();
  await expect(page.getByText('Demo transfer recorded')).toBeVisible();
  expect(minor(await page.getByTestId('networth').innerText())).toBe(nw0);
  expect(minor(await page.getByTestId('month-out').innerText())).toBe(out0);
  await page.getByRole('tab', { name: 'Refund' }).click();
  await page.getByTestId('demo-amount').fill('100');
  await page.getByTestId('demo-desc').fill('Returned item');
  await page.getByTestId('demo-submit').click();
  await expect(page.getByText('Demo refund recorded')).toBeVisible();
  expect(minor(await page.getByTestId('month-out').innerText())).toBe(out0 + 10_000); // −out shrinks
  expect(minor(await page.getByTestId('networth').innerText())).toBe(nw0 + 10_000);
});

test('invalid input fails visibly and changes nothing', async ({ page }) => {
  await open(page);
  const nw0 = await page.getByTestId('networth').innerText();
  await page.getByTestId('demo-amount').fill('12.345');
  await page.getByTestId('demo-desc').fill('Too precise');
  await page.getByTestId('demo-submit').click();
  await expect(page.getByTestId('demo-error')).toBeVisible();
  await expect(page.locator('[data-testid="agent-tag"][data-phase="failing"]')).toHaveCount(1);
  await expect(page.getByText('Not recorded (demo)')).toBeVisible();
  expect(await page.getByTestId('networth').innerText()).toBe(nw0);
});

test('scenario inputs change the hypothetical projection', async ({ page }) => {
  await open(page);
  const end0 = await page.getByTestId('sc-end').innerText();
  await page.getByTestId('sc-lost').fill('3');
  await expect(page.getByTestId('sc-end')).not.toHaveText(end0);
  const end1 = minor(await page.getByTestId('sc-end').innerText());
  await page.getByTestId('sc-shock').fill('50000');
  await expect.poll(async () => minor(await page.getByTestId('sc-end').innerText())).toBe(end1 - 5_000_000);
  await expect(page.getByTestId('scenario')).toContainText('Hypothetical');
});

test('reset restores the original fictional figures', async ({ page }) => {
  await open(page);
  const nw0 = await page.getByTestId('networth').innerText();
  await page.getByTestId('demo-amount').fill('999');
  await page.getByTestId('demo-desc').fill('Temporary');
  await page.getByTestId('demo-submit').click();
  await expect(page.getByTestId('networth')).not.toHaveText(nw0);
  await page.getByTestId('reset-demo').click();
  await expect(page.getByTestId('networth')).toHaveText(nw0);
});

test('mobile: no horizontal overflow and the demo composer is reachable', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto('./');
  await expect(page.getByTestId('city-canvas')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId('demo-submit')).toBeVisible();
  await ctx.close();
});
