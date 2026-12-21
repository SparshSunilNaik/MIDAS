/** Automated accessibility checks (axe-core) on every main page of the synthetic showcase. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('no serious or critical axe violations on main pages', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  // reuse the profile created by midas.spec.ts when run in the same server; otherwise sign in
  if (await page.getByTestId('passphrase').isVisible().catch(() => false)) {
    if (await page.getByTestId('setup-code').isVisible().catch(() => false)) {
      await page.getByTestId('setup-code').fill('E2E-SETUP-CODE');
      await page.getByTestId('setup-name').fill('A11y');
      await page.getByTestId('passphrase2').fill('synthetic test passphrase');
    }
    await page.getByTestId('passphrase').fill('synthetic test passphrase');
    await page.getByTestId('auth-submit').click();
  }
  await page.getByTestId('city-canvas').waitFor();
  const results: string[] = [];
  for (const path of ['/', '/ledger', '/budgets', '/goals', '/forecasts', '/portfolio', '/council', '/reports', '/import', '/settings']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(400);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    for (const v of r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) {
      results.push(`${path}: ${v.id} (${v.impact}) — ${v.nodes.length} node(s): ${v.nodes[0]?.target.join(' ')}`);
    }
  }
  expect(results, results.join('\n')).toEqual([]);
});
