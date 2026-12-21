/** Start MIDAS on an isolated, freshly wiped synthetic data dir for browser tests. */
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const dir = resolve('tests/e2e/.tmp/data');
rmSync(dir, { recursive: true, force: true });
process.env.MIDAS_DATA_DIR = dir;
process.env.MIDAS_PORT ??= '4810';
process.env.MIDAS_SETUP_CODE = 'E2E-SETUP-CODE';
await import('../src/server/main.ts');
