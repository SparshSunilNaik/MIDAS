/**
 * Browser tests for the STATIC showcase build (no MIDAS server). Run `npm run build:showcase` first.
 * Serves web/dist-showcase under /MIDAS/ exactly like a GitHub Pages project site.
 */
import { defineConfig, devices } from '@playwright/test';

const port = 4872;

export default defineConfig({
  testDir: 'tests/showcase',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['list']] : 'list',
  use: { baseURL: `http://127.0.0.1:${port}/MIDAS/`, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `node scripts/serve-static.ts web/dist-showcase --base=/MIDAS/ --port=${port}`,
    url: `http://127.0.0.1:${port}/MIDAS/`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
