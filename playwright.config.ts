import { defineConfig, devices } from '@playwright/test';

const port = 4810;
// One browser per run: the suite is a single serial story on a freshly wiped server.
// MIDAS_E2E_BROWSER=firefox|webkit npx playwright test
const browser = process.env.MIDAS_E2E_BROWSER ?? 'chromium';
const device = { chromium: devices['Desktop Chrome'], firefox: devices['Desktop Firefox'], webkit: devices['Desktop Safari'] }[browser];
if (!device) throw new Error(`Unknown MIDAS_E2E_BROWSER: ${browser}`);

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: browser, use: { ...device, viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: 'node scripts/e2e-server.ts',
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
