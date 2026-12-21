/**
 * MIDAS server entrypoint.
 *   MIDAS_DATA_DIR   where system.db and space databases live (default: ~/.midas)
 *   MIDAS_PORT       default 4777
 *   MIDAS_HOST       default 127.0.0.1 (loopback only)
 *   MIDAS_ALLOW_REMOTE=1  required to bind a non-loopback address (not recommended)
 *   MIDAS_SETUP_CODE fixed first-run setup code (tests only)
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { todayIn } from '../core/dates.ts';
import { randomToken } from '../core/ids.ts';
import { runAutoPost } from '../db/planning.ts';
import { createApp, ensureShowcase } from './app.ts';
import { SystemStore } from './system.ts';

// new files (databases, WAL/SHM, backups) are created owner-only: 0600 files, 0700 folders
if (process.platform !== 'win32') process.umask(0o077);

const dataDir = process.env.MIDAS_DATA_DIR || join(homedir(), '.midas');
const port = Number(process.env.MIDAS_PORT || 4777);
const host = process.env.MIDAS_HOST || '127.0.0.1';
const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
if (!loopback && process.env.MIDAS_ALLOW_REMOTE !== '1') {
  console.error(`Refusing to bind ${host}: MIDAS is a single-user local app. Set MIDAS_ALLOW_REMOTE=1 only behind your own authenticated, TLS-terminating proxy.`);
  process.exit(1);
}

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const system = new SystemStore(dataDir);
ensureShowcase(system, todayIn(tz));

let setupCode: string | null = null;
if (!system.hasProfile()) {
  const raw = process.env.MIDAS_SETUP_CODE || randomToken(5).toUpperCase();
  setupCode = raw.length === 10 && !process.env.MIDAS_SETUP_CODE ? `${raw.slice(0, 5)}-${raw.slice(5)}` : raw;
}

const extraHosts = (process.env.MIDAS_ALLOWED_HOSTS || '').split(',').map((s) => s.trim()).filter(Boolean);
const app = createApp({
  system,
  port,
  allowedHosts: loopback ? extraHosts : [`${host}:${port}`, ...extraHosts],
  allowedOrigins: (process.env.MIDAS_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  setupCode: () => (system.hasProfile() ? null : setupCode),
  timeZone: tz,
});

function autoPostAll() {
  for (const s of system.spaces()) {
    if (s.kind === 'showcase') continue;
    try {
      const posted = runAutoPost(system.openSpace(s.id));
      if (posted.length) console.log(`[midas] auto-posted ${posted.length} scheduled item(s) in "${s.name}" (opted-in templates only)`);
    } catch (e) {
      console.error('[midas] auto-post failed:', (e as Error).message);
    }
  }
}
autoPostAll();
const timer = setInterval(autoPostAll, 15 * 60_000);
timer.unref();

const server = serve({ fetch: app.fetch, port, hostname: host }, () => {
  const url = `http://${host === '::1' ? '[::1]' : host}:${port}`;
  const gold = (s: string) => `\x1b[38;2;232;193;118m${s}\x1b[0m`;
  console.log('');
  console.log(gold('  ◆ MIDAS') + '  — the financial city of 2099');
  console.log(`  ${url}`);
  console.log(`  data: ${dataDir}`);
  if (setupCode) {
    console.log('');
    console.log(`  First run — open ${gold(`${url}/?setup=${setupCode}`)}`);
    console.log(`  Setup code: ${gold(setupCode)}  (needed once to create your local owner profile)`);
  }
  console.log('');
});

function shutdown() {
  clearInterval(timer);
  server.close();
  system.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
