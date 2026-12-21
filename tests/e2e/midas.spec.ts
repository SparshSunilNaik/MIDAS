/**
 * End-to-end acceptance flow against an isolated, synthetic-only MIDAS server
 * (tests/e2e/.tmp/data is wiped on every run). Never touches real user data.
 */
import { type Browser, expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

let page: Page;

async function apiGet<T>(p: Page, path: string): Promise<T> {
  return p.evaluate(async (u) => (await fetch(u, { credentials: 'same-origin' })).json(), path) as Promise<T>;
}

async function apiPost<T>(p: Page, path: string, body: unknown, key?: string): Promise<{ status: number; json: T }> {
  return p.evaluate(
    async ({ path, body, key }) => {
      const st = (await (await fetch('/api/auth/state')).json()) as { csrf: string };
      const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-MIDAS-CSRF': st.csrf };
      if (key) headers['Idempotency-Key'] = key;
      const r = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
      return { status: r.status, json: await r.json() };
    },
    { path, body, key },
  ) as Promise<{ status: number; json: T }>;
}

interface Acc {
  id: string;
  name: string;
  type: string;
  balance: number;
}
const accounts = async () => (await apiGet<{ accounts: Acc[] }>(page, '/api/accounts')).accounts;
const entryCount = async () => (await apiGet<{ total: number }>(page, '/api/entries?limit=1')).total;
const acct = async (name: string) => (await accounts()).find((a) => a.name === name)!;

async function record(type: 'Expense' | 'Income' | 'Transfer', amount: string, desc: string, from?: string, to?: string) {
  await page.getByTestId('record-btn').click();
  const modal = page.getByRole('dialog', { name: 'Record a transaction' });
  await modal.getByRole('tab', { name: type }).click();
  await modal.getByTestId('composer-amount').fill(amount);
  if (from) await modal.getByTestId('composer-account').selectOption({ label: from });
  if (to) await modal.getByTestId('composer-counter').selectOption({ label: to });
  await modal.getByTestId('composer-desc').fill(desc);
  await modal.getByTestId('composer-submit').click();
  await expect(modal).toBeHidden();
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
});

test('first run: setup code required, profile created, showcase city opens', async () => {
  await page.goto('/');
  await expect(page.getByTestId('setup-code')).toBeVisible();
  await page.getByTestId('setup-code').fill('WRONG');
  await page.getByTestId('setup-name').fill('E2E Owner');
  await page.getByTestId('passphrase').fill('synthetic test passphrase');
  await page.getByTestId('passphrase2').fill('synthetic test passphrase');
  await page.getByTestId('auth-submit').click();
  await expect(page.getByRole('alert')).toContainText('Setup code');
  await page.getByTestId('setup-code').fill('E2E-SETUP-CODE');
  await page.getByTestId('auth-submit').click();
  await expect(page.getByTestId('city-canvas')).toBeVisible();
  await expect(page.getByText('Showcase · fictional data')).toBeVisible();
  await expect(page.getByTestId('networth')).toContainText('₹');
  const integrity = await apiGet<{ ok: boolean }>(page, '/api/integrity');
  expect(integrity.ok).toBe(true);
});

test('security: CSRF, origin and host checks hold for an authenticated browser', async () => {
  const noCsrf = await page.evaluate(async () => (await fetch('/api/operations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status);
  expect(noCsrf).toBe(403);
  const r = await page.request.get('/api/health', { headers: { Host: 'evil.example:4810' } });
  expect(r.status()).toBe(421);
  const anon = await page.request.fetch('/api/accounts', { headers: { Cookie: '' } });
  expect(anon.status()).toBe(401);
});

test('create a personal space and an account with an opening balance', async () => {
  await page.goto('/settings');
  await page.getByTestId('space-name').fill('E2E Finances');
  await page.getByTestId('space-create').click();
  await expect(page).toHaveURL(/\/ledger/);
  await page.getByTestId('new-account').click();
  await page.getByTestId('account-name').fill('Test Bank');
  await page.getByTestId('account-opening').fill('50,000.00');
  await page.getByTestId('account-submit').click();
  await expect(page.getByText('Account “Test Bank” created')).toBeVisible();
  await page.getByTestId('new-account').click();
  await page.getByTestId('account-name').fill('Test Wallet');
  await page.getByTestId('account-submit').click();
  expect((await acct('Test Bank')).balance).toBe(5_000_000);
  expect(await entryCount()).toBe(1);
});

test('record income, expense and transfer with exact ledger results', async () => {
  await page.goto('/');
  await record('Income', '85000', 'Salary (synthetic)', 'Test Bank', 'Salary');
  await expect(page.getByText('Income recorded in the ledger')).toBeVisible();
  await record('Expense', '1,234.56', 'Groceries (synthetic)', 'Test Bank', 'Groceries');
  await record('Transfer', '2000', 'ATM (synthetic)', 'Test Bank', 'Test Wallet');
  // 50,000 + 85,000 − 1,234.56 − 2,000 = 1,31,765.44
  expect((await acct('Test Bank')).balance).toBe(13_176_544);
  expect((await acct('Test Wallet')).balance).toBe(200_000);
  expect((await acct('Groceries')).balance).toBe(123_456);
  // transfers are not spending
  const ov = await apiGet<{ snapshot: { monthExpense: number; monthIncome: number } }>(page, '/api/overview');
  expect(ov.snapshot.monthExpense).toBe(123_456);
  expect(ov.snapshot.monthIncome).toBe(8_500_000);
  expect(await entryCount()).toBe(4);
});

test('courier waits for the ledger, then delivers; failures are shown and never posted', async () => {
  await page.goto('/');
  // slow the API so the pending state is observable
  await page.route('**/api/operations', async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  const before = await entryCount();
  await page.getByTestId('composer-amount').first().fill('99');
  await page.getByTestId('composer-desc').first().fill('Tea (synthetic)');
  await page.getByTestId('composer-submit').first().click();
  await expect(page.locator('[data-testid="agent-tag"][data-phase="waiting"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="agent-tag"][data-phase="waiting"]')).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByText('Expense recorded in the ledger')).toBeVisible();
  expect(await entryCount()).toBe(before + 1);
  await page.unroute('**/api/operations');
  // a server-side failure must not report success
  await page.route('**/api/operations', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unbalanced', message: 'Simulated rejection' } }) }));
  await page.getByTestId('composer-amount').first().fill('5');
  await page.getByTestId('composer-desc').first().fill('Will fail');
  await page.getByTestId('composer-submit').first().click();
  await expect(page.locator('[data-testid="agent-tag"][data-phase="failing"]')).toHaveCount(1);
  await expect(page.getByText('Not recorded', { exact: true }).first()).toBeVisible();
  await page.unroute('**/api/operations');
  expect(await entryCount()).toBe(before + 1);
});

test('double-click and retried requests post exactly once', async () => {
  const before = await entryCount();
  await page.goto('/');
  await page.getByTestId('composer-amount').first().fill('42');
  await page.getByTestId('composer-desc').first().fill('Double click (synthetic)');
  await page.getByTestId('composer-submit').first().dblclick();
  await expect(page.getByText('Expense recorded in the ledger').first()).toBeVisible();
  await page.waitForTimeout(600);
  expect(await entryCount()).toBe(before + 1);
  const bank = await acct('Test Bank');
  const food = await acct('Dining');
  const body = { type: 'expense', accountId: bank.id, categoryId: food.id, amount: '10.00', date: '2026-12-01', description: 'Retry (synthetic)' };
  const a = await apiPost<{ replayed: boolean; entry: { id: string } }>(page, '/api/operations', body, 'e2e-retry-key-01');
  const b = await apiPost<{ replayed: boolean; entry: { id: string } }>(page, '/api/operations', body, 'e2e-retry-key-01');
  expect(a.status).toBe(201);
  expect(b.status).toBe(200);
  expect(b.json.replayed).toBe(true);
  expect(b.json.entry.id).toBe(a.json.entry.id);
  expect(await entryCount()).toBe(before + 2);
});

test('inspect a journal entry and reverse it; replay never reposts', async () => {
  await page.goto('/ledger');
  await page.getByTestId('ledger-search').fill('Groceries (synthetic)');
  await expect(page.getByTestId('ledger-row')).toHaveCount(1);
  await page.getByTestId('ledger-row').first().click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText('✓ balanced');
  await expect(drawer).toContainText('₹1,234.56');
  const before = await entryCount();
  await drawer.getByRole('button', { name: /Replay courier/ }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.waitForTimeout(500);
  expect(await entryCount()).toBe(before);
  await page.goto('/ledger');
  await page.getByTestId('ledger-search').fill('Groceries (synthetic)');
  await expect(page.getByTestId('ledger-row')).toHaveCount(1);
  await page.getByTestId('ledger-row').first().click();
  await expect(page.getByRole('dialog')).toContainText('Groceries (synthetic)');
  const groceriesBefore = (await acct('Groceries')).balance; // other tests may have used Groceries too (recent picks)
  await page.getByRole('button', { name: 'Reverse entry…' }).click();
  await page.getByTestId('confirm-reverse').click();
  await expect(page.getByText('Reversal posted')).toBeVisible();
  expect(await entryCount()).toBe(before + 1);
  expect((await acct('Groceries')).balance).toBe(groceriesBefore - 123_456);
  await expect(page.getByRole('dialog')).toContainText('Reversed');
});

test('budget and savings goal with earmark', async () => {
  await page.goto('/budgets');
  await page.getByTestId('budget-category').selectOption({ label: 'Dining' });
  await page.getByTestId('budget-amount').fill('5000');
  await page.getByTestId('budget-save').click();
  await expect(page.getByTestId('budget-row')).toHaveCount(1);
  await page.goto('/goals');
  await page.getByTestId('goal-name').fill('Synthetic Trip');
  await page.getByTestId('goal-target').fill('20000');
  await page.getByRole('combobox', { name: 'Earmark against' }).selectOption({ label: 'Test Bank' });
  await page.getByTestId('goal-create').click();
  await expect(page.getByTestId('goal-card')).toHaveCount(1);
  await page.getByTestId('goal-amount').fill('5000');
  await page.getByTestId('goal-contribute').click();
  await expect(page.getByTestId('goal-card')).toContainText('25%');
  // earmarks cannot exceed the account balance
  await page.getByTestId('goal-amount').fill('9999999');
  await page.getByTestId('goal-contribute').click();
  await expect(page.getByText('Not saved')).toBeVisible();
});

test('run and compare scenarios without touching the ledger', async () => {
  const before = await entryCount();
  await page.goto('/forecasts');
  await page.getByTestId('scenario-name').fill('E2E what-if');
  await page.getByTestId('scenario-run').click();
  await expect(page.getByTestId('scenario-result')).toBeVisible();
  await page.getByTestId('scenario-save').click();
  await page.getByTestId('compare-tab').click();
  await page.getByTestId('compare-run').click();
  await expect(page.getByTestId('compare-result')).toBeVisible();
  expect(await entryCount()).toBe(before);
});

test('import a synthetic CSV, detect duplicates on re-import, roll back', async () => {
  const before = await entryCount();
  const bank = await acct('Test Bank');
  const csv = 'Date,Description,Amount\n2026-12-02,Nimbus Grocers (synthetic),-450.00\n2026-12-03,Orbit Transit (synthetic),-120.50\n2026-12-04,Freelance (synthetic),3000\n';
  const mapping = { date: 'Date', description: 'Description', amount: 'Amount', dateFormat: 'YYYY-MM-DD', amountSign: 'positive_is_inflow', decimalSeparator: '.' };
  const cats = await accounts();
  const input = { fileName: 'synthetic.csv', text: csv, accountId: bank.id, mapping, defaultIncomeCategoryId: cats.find((a) => a.name === 'Freelance')!.id, defaultExpenseCategoryId: cats.find((a) => a.name === 'Groceries')!.id, rules: [] };
  const groceriesBefore = (await acct('Groceries')).balance;
  const prev = await apiPost<{ summary: { ready: number } }>(page, '/api/imports/preview', input);
  expect(prev.json.summary.ready).toBe(3);
  const commit = await apiPost<{ posted: number; batchId: string }>(page, '/api/imports/commit', { ...input, confirm: true }, 'e2e-import-01');
  expect(commit.json.posted).toBe(3);
  expect(await entryCount()).toBe(before + 3);
  const again = await apiPost<{ summary: { ready: number; duplicate: number } }>(page, '/api/imports/preview', input);
  expect(again.json.summary.duplicate).toBe(3);
  const commit2 = await apiPost<{ posted: number }>(page, '/api/imports/commit', { ...input, confirm: true }, 'e2e-import-02');
  expect(commit2.json.posted).toBe(0);
  await page.goto('/import');
  await expect(page.getByTestId('import-rollback').first()).toBeVisible();
  const rb = await apiPost<{ reversed: number }>(page, `/api/imports/${commit.json.batchId}/rollback`, {});
  expect(rb.json.reversed).toBe(3);
  expect((await acct('Groceries')).balance).toBe(groceriesBefore);
});

test('exports, backup, and restore into a scratch space', async () => {
  const csv = await page.request.get('/api/export/journal.csv');
  expect(csv.status()).toBe(200);
  const text = await csv.text();
  expect(text.split('\n')[0]).toContain('entry_id');
  expect(text).not.toMatch(/\n=|,=/);
  const backup = await page.request.get('/api/backup');
  expect(backup.status()).toBe(200);
  const json = await backup.json();
  const r = await apiPost<{ space: { id: string }; result: { balancesVerified: boolean } }>(page, '/api/backup/restore', { name: 'E2E Restored', backup: json });
  expect(r.status).toBe(201);
  expect(r.json.result.balancesVerified).toBe(true);
  json.checksum = '0'.repeat(64);
  const bad = await apiPost<{ error: { code: string } }>(page, '/api/backup/restore', { name: 'Tampered', backup: json });
  expect(bad.status).toBe(400);
});

test('AI Council: deterministic analyst report; Ollama stays off without consent', async () => {
  await page.goto('/council');
  await expect(page.getByTestId('provider-analyst')).toBeVisible();
  await page.getByTestId('ai-run').click();
  await expect(page.getByTestId('ai-report')).toBeVisible({ timeout: 15_000 });
  const denied = await apiPost<{ error: { code: string } }>(page, '/api/ai/run', { provider: 'ollama', task: 'monthly_report', params: {} });
  expect(denied.status).toBe(403);
  expect(denied.json.error.code).toBe('ollama_disabled');
  const providers = await apiGet<{ controllers: { id: string; directExecution: boolean }[] }>(page, '/api/ai/providers');
  for (const c of providers.controllers.filter((x) => ['claude-code', 'codex', 'opencode'].includes(x.id))) expect(c.directExecution).toBe(false);
});

test('navigation across every page while authenticated, including a hard refresh', async () => {
  for (const path of ['/', '/ledger', '/budgets', '/goals', '/forecasts', '/portfolio', '/council', '/reports', '/import', '/settings']) {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.getByTestId('setup-code')).toHaveCount(0);
  }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  const before = await entryCount();
  await page.goto('/');
  await page.reload();
  await page.waitForTimeout(800);
  expect(await entryCount()).toBe(before); // reload never reposts
});

test('reduced motion: confirmation without walking', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', storageState: await page.context().storageState() });
  const p = await ctx.newPage();
  await p.goto('/');
  await p.getByTestId('composer-amount').first().fill('7');
  await p.getByTestId('composer-desc').first().fill('Reduced motion (synthetic)');
  await p.getByTestId('composer-submit').first().click();
  await expect(p.getByText('Expense recorded in the ledger')).toBeVisible();
  await expect(p.locator('[data-testid="agent-tag"][data-phase="delivering"]')).toHaveCount(1);
  await ctx.close();
});

test('mobile layout prioritises overview and quick entry', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState() });
  const p = await ctx.newPage();
  await p.goto('/');
  await expect(p.getByRole('navigation', { name: 'Mobile' })).toBeVisible();
  await expect(p.getByTestId('networth')).toBeVisible();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await p.getByRole('button', { name: 'Record a transaction' }).click();
  await expect(p.getByRole('dialog', { name: 'Record a transaction' })).toBeVisible();
  await ctx.close();
});
