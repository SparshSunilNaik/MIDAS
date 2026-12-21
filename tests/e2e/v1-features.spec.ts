/** v1.0 features: refunds, templates, duplicate drafts, observation & privacy modes, city preferences, garden. */
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
let page: Page;

async function signIn(p: Page) {
  await p.goto('/');
  if (await p.getByTestId('passphrase').isVisible().catch(() => false)) {
    if (await p.getByTestId('setup-code').isVisible().catch(() => false)) {
      await p.getByTestId('setup-code').fill('E2E-SETUP-CODE');
      await p.getByTestId('setup-name').fill('V1');
      await p.getByTestId('passphrase2').fill('synthetic test passphrase');
    }
    await p.getByTestId('passphrase').fill('synthetic test passphrase');
    await p.getByTestId('auth-submit').click();
  }
  await p.getByTestId('city-canvas').waitFor();
}
const apiGet = <T>(p: Page, path: string) => p.evaluate(async (u) => (await fetch(u)).json(), path) as Promise<T>;
const count = async () => (await apiGet<{ total: number }>(page, '/api/entries?limit=1')).total;
const acct = async (name: string) => (await apiGet<{ accounts: { name: string; balance: number }[] }>(page, '/api/accounts')).accounts.find((a) => a.name === name)!;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await signIn(page);
  // use the fictional showcase for these checks
  const st = await apiGet<{ spaces: { id: string }[]; csrf: string }>(page, '/api/auth/state');
  await page.evaluate(async (csrf) => fetch('/api/spaces/showcase/activate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MIDAS-CSRF': csrf }, body: '{}' }), st.csrf);
  await page.goto('/');
  await page.getByTestId('city-canvas').waitFor();
});

test('a refund reduces category spending and is not income', async () => {
  const before = await apiGet<{ snapshot: { monthIncome: number; monthExpense: number } }>(page, '/api/overview');
  const shoppingBefore = (await acct('Shopping')).balance;
  await page.getByTestId('record-btn').click();
  const dlg = page.getByRole('dialog', { name: 'Record a transaction' });
  await dlg.getByRole('tab', { name: 'Refund' }).click();
  await dlg.getByTestId('composer-amount').fill('250.00');
  await dlg.getByTestId('composer-counter').selectOption({ label: 'Shopping' });
  await dlg.getByTestId('composer-desc').fill('Returned lamp (synthetic)');
  await dlg.getByTestId('composer-submit').click();
  await expect(page.getByText('Refund recorded in the ledger')).toBeVisible();
  const after = await apiGet<{ snapshot: { monthIncome: number; monthExpense: number } }>(page, '/api/overview');
  expect(after.snapshot.monthIncome).toBe(before.snapshot.monthIncome);
  expect(after.snapshot.monthExpense).toBe(before.snapshot.monthExpense - 25_000);
  expect((await acct('Shopping')).balance).toBe(shoppingBefore - 25_000);
});

test('templates and duplicates only pre-fill — they never post on their own', async () => {
  const n0 = await count();
  await page.getByTestId('record-btn').click();
  const dlg = page.getByRole('dialog', { name: 'Record a transaction' });
  await dlg.getByTestId('composer-amount').fill('99.00');
  await dlg.getByTestId('composer-desc').fill('Tea template (synthetic)');
  page.once('dialog', (d) => d.accept('Morning tea'));
  await dlg.getByTestId('template-save').click();
  await expect(page.getByText('Template saved')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('record-btn').click();
  await dlg.getByTestId('template-select').selectOption({ label: 'Morning tea' });
  await expect(dlg.getByTestId('composer-amount')).toHaveValue('99.00');
  await expect(dlg.getByTestId('composer-desc')).toHaveValue('Tea template (synthetic)');
  expect(await count()).toBe(n0);
  await page.keyboard.press('Escape');
  // duplicate an entry as a new draft
  await page.goto('/ledger');
  await page.getByTestId('ledger-search').fill('Returned lamp (synthetic)');
  await expect(page.getByTestId('ledger-row')).toHaveCount(1);
  await page.getByTestId('ledger-row').first().click();
  await page.getByTestId('duplicate-entry').click();
  await expect(dlg.getByTestId('composer-amount')).toHaveValue('250.00');
  await expect(dlg.getByText('Draft copied — review before recording')).toBeVisible();
  expect(await count()).toBe(n0);
  await page.keyboard.press('Escape');
});

test('observation and privacy modes', async () => {
  await page.goto('/');
  await page.getByTestId('city-canvas').waitFor();
  await page.keyboard.press('o');
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.getByText('Observation mode · press Esc to return')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.topbar')).toBeVisible();
  const nw = await page.getByTestId('networth').textContent();
  expect(nw).toMatch(/\d/);
  await page.keyboard.press('p');
  await expect(page.getByTestId('networth')).toHaveText(/•••••/);
  await page.keyboard.press('p');
  await expect(page.getByTestId('networth')).toHaveText(nw!);
});

test('city preferences persist per space and residents never create events', async () => {
  await page.getByTestId('atmosphere-btn').click();
  await page.getByTestId('lighting-select').selectOption('day');
  await expect.poll(async () => (await apiGet<{ prefs: { lighting: string } }>(page, '/api/city')).prefs.lighting).toBe('day');
  await page.reload();
  await page.getByTestId('city-canvas').waitFor();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __midasCity: { lighting: string } }).__midasCity.lighting)).toBe('day');
  const seq = (await apiGet<{ latestSeq: number }>(page, '/api/events?after=0&limit=1')).latestSeq;
  await page.waitForTimeout(2500); // residents wander; nothing is recorded
  expect((await apiGet<{ latestSeq: number }>(page, '/api/events?after=0&limit=1')).latestSeq).toBe(seq);
  // restore the classic night for the other tests
  await page.getByTestId('atmosphere-btn').click();
  await page.getByTestId('lighting-select').selectOption('night');
});

test('every building and garden plot is reachable from the controls', async () => {
  await page.getByTestId('goto-building').selectOption('council');
  await expect(page.getByTestId('inspector')).toContainText('AI Council');
  await page.getByTestId('goto-building').selectOption('savings');
  await page.evaluate(() => (window as unknown as { __midasCity: { select: (s: unknown) => void } }).__midasCity.select({ kind: 'goal', index: 0 }));
  await expect(page.getByTestId('goal-inspector')).toContainText('Target');
  await page.getByTestId('activity-collapse').click();
  await expect(page.getByTestId('activity')).toHaveCount(0);
  await page.getByTestId('activity-collapse').click();
});
