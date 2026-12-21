/**
 * Security regression suite: drives the real Hono app in-process (no network) against a temp
 * SystemStore with synthetic data. Covers host/origin/CSRF checks, authentication on every API
 * family, session lifecycle (fixation, logout, revoke, restart, expiry), body limits and media types.
 */
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, ensureShowcase } from '../../src/server/app.ts';
import { resetRateLimits } from '../../src/server/http.ts';
import { SESSION_IDLE_MS, SystemStore } from '../../src/server/system.ts';

const PORT = 4777;
const HOST = `127.0.0.1:${PORT}`;
const ORIGIN = `http://${HOST}`;
const SETUP = 'SEC-TEST-CODE';
const PASS = 'synthetic security passphrase';

let dir: string;
let system: SystemStore;
let app: ReturnType<typeof createApp>;

const env = { incoming: { socket: { remoteAddress: '127.0.0.1', remotePort: 50000, remoteFamily: 'IPv4' } } };

function make() {
  system = new SystemStore(dir);
  ensureShowcase(system, '2026-12-22');
  app = createApp({ system, port: PORT, setupCode: () => (system.hasProfile() ? null : SETUP), webDist: join(dir, 'no-dist'), timeZone: 'UTC' });
}

beforeEach(() => {
  resetRateLimits();
  dir = mkdtempSync(join(tmpdir(), 'midas-sec-'));
  make();
});
afterEach(() => {
  system.close();
  rmSync(dir, { recursive: true, force: true });
});

interface Jar {
  cookie: string | null;
  csrf: string | null;
}

async function req(path: string, init: RequestInit & { jar?: Jar; host?: string; csrf?: boolean } = {}) {
  const headers = new Headers(init.headers);
  headers.set('host', init.host ?? HOST);
  if (init.jar?.cookie) headers.set('cookie', init.jar.cookie);
  if (init.csrf !== false && init.jar?.csrf && init.method && init.method !== 'GET') headers.set('x-midas-csrf', init.jar.csrf);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const res = await app.request(`http://${HOST}${path}`, { ...init, headers }, env);
  const setCookie = res.headers.get('set-cookie');
  if (init.jar && setCookie) {
    const m = /midas_sid=([^;]*)/.exec(setCookie);
    if (m) init.jar.cookie = m[1] ? `midas_sid=${m[1]}` : null;
  }
  return res;
}

async function setup(): Promise<Jar> {
  const jar: Jar = { cookie: null, csrf: null };
  const r = await req('/api/auth/setup', { method: 'POST', jar, body: JSON.stringify({ setupCode: SETUP, displayName: 'Tester', passphrase: PASS }) });
  expect(r.status).toBe(200);
  jar.csrf = ((await r.json()) as { csrf: string }).csrf;
  return jar;
}

async function login(): Promise<Jar> {
  const jar: Jar = { cookie: null, csrf: null };
  const r = await req('/api/auth/login', { method: 'POST', jar, body: JSON.stringify({ passphrase: PASS }) });
  expect(r.status).toBe(200);
  jar.csrf = ((await r.json()) as { csrf: string }).csrf;
  return jar;
}

describe('transport and origin checks', () => {
  it('rejects unknown Host headers (DNS rebinding) with 421', async () => {
    for (const host of ['evil.example', 'evil.example:4777', '127.0.0.1:9999', 'localhost']) {
      expect((await req('/api/health', { host })).status, host).toBe(421);
    }
    expect((await req('/api/health')).status).toBe(200);
  });

  it('sets the session cookie HttpOnly, SameSite=Strict, Path=/', async () => {
    const r = await req('/api/auth/setup', { method: 'POST', body: JSON.stringify({ setupCode: SETUP, displayName: 'T', passphrase: PASS }) });
    const c = r.headers.get('set-cookie')!;
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Strict/i);
    expect(c).toMatch(/Path=\//);
  });

  it('sends a strict CSP and anti-framing headers', async () => {
    const r = await req('/api/health');
    expect(r.headers.get('content-security-policy')).toMatch(/default-src 'self'.*frame-ancestors 'none'/);
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects cross-origin and cross-site writes even with a valid session and CSRF token', async () => {
    const jar = await setup();
    const body = JSON.stringify({ name: 'x', type: 'asset', subtype: 'bank' });
    expect((await req('/api/accounts', { method: 'POST', jar, body, headers: { origin: 'http://evil.example' } })).status).toBe(403);
    expect((await req('/api/accounts', { method: 'POST', jar, body, headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await req('/api/accounts', { method: 'POST', jar, body, headers: { origin: ORIGIN, 'sec-fetch-site': 'same-origin' } })).status).toBe(201);
  });

  it('requires the CSRF header on every write', async () => {
    const jar = await setup();
    const r = await req('/api/accounts', { method: 'POST', jar, csrf: false, body: JSON.stringify({ name: 'x', type: 'asset' }) });
    expect(r.status).toBe(403);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('csrf');
    const wrong = await req('/api/accounts', { method: 'POST', jar: { ...jar, csrf: 'f'.repeat(48) }, body: JSON.stringify({ name: 'x', type: 'asset' }) });
    expect(wrong.status).toBe(403);
  });

  it('requires a JSON content type for JSON bodies (blocks simple HTML form posts)', async () => {
    const jar = await setup();
    const r = await req('/api/accounts', { method: 'POST', jar, body: 'name=x&type=asset', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(r.status).toBe(415);
  });

  it('enforces body size limits', async () => {
    const jar = await setup();
    const big = JSON.stringify({ name: 'x'.repeat(300 * 1024), type: 'asset' });
    expect((await req('/api/accounts', { method: 'POST', jar, body: big })).status).toBe(413);
  });
});

describe('authentication', () => {
  it('every API family requires a session', async () => {
    const paths = [
      '/api/overview',
      '/api/accounts',
      '/api/entries',
      '/api/events',
      '/api/audit',
      '/api/budgets',
      '/api/goals',
      '/api/recurring',
      '/api/reports/cashflow',
      '/api/scenarios',
      '/api/portfolio',
      '/api/imports',
      '/api/export/journal.csv',
      '/api/backup',
      '/api/ai/providers',
      '/api/ai/reports',
      '/api/ai/mcp-access',
      '/api/spaces',
      '/api/auth/sessions',
    ];
    for (const p of paths) expect((await req(p)).status, p).toBe(401);
    expect((await req('/api/backup/restore', { method: 'POST', body: '{}' })).status).toBe(401);
  });

  it('setup requires the terminal setup code and only works once', async () => {
    const bad = await req('/api/auth/setup', { method: 'POST', body: JSON.stringify({ setupCode: 'WRONG', displayName: 'T', passphrase: PASS }) });
    expect(bad.status).toBe(403);
    await setup();
    const again = await req('/api/auth/setup', { method: 'POST', body: JSON.stringify({ setupCode: SETUP, displayName: 'T', passphrase: PASS }) });
    expect(again.status).toBe(409);
  });

  it('a wrong passphrase is rejected', async () => {
    await setup();
    const r = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ passphrase: 'not the passphrase' }) });
    expect(r.status).toBe(401);
  });

  it('login issues a fresh token and invalidates any session presented with it (fixation)', async () => {
    const first = await setup();
    const before = first.cookie;
    const r = await req('/api/auth/login', { method: 'POST', jar: first, body: JSON.stringify({ passphrase: PASS }) });
    expect(r.status).toBe(200);
    expect(first.cookie).not.toBe(before);
    expect((await req('/api/accounts', { jar: { cookie: before, csrf: null } })).status).toBe(401);
  });

  it('logout invalidates the session server-side', async () => {
    const jar = await setup();
    const old = jar.cookie;
    expect((await req('/api/auth/logout', { method: 'POST', jar, body: '{}' })).status).toBe(200);
    expect((await req('/api/accounts', { jar: { cookie: old, csrf: null } })).status).toBe(401);
  });

  it('rejects malformed session cookies without touching the database', async () => {
    for (const cookie of ['midas_sid=../../etc', 'midas_sid=' + 'z'.repeat(64), "midas_sid=' OR 1=1 --"]) {
      expect((await req('/api/accounts', { jar: { cookie, csrf: null } })).status, cookie).toBe(401);
    }
  });
});

describe('session management', () => {
  it('lists sessions without exposing tokens, hashes or CSRF secrets', async () => {
    const a = await setup();
    await login();
    const r = await req('/api/auth/sessions', { jar: a });
    const { sessions } = (await r.json()) as { sessions: Record<string, unknown>[] };
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    const raw = JSON.stringify(sessions);
    expect(raw).not.toContain(a.cookie!.split('=')[1]!);
    expect(raw).not.toContain(a.csrf!);
    for (const s of sessions) {
      expect(Object.keys(s).sort()).toEqual(['absoluteExpiresAt', 'activeSpace', 'createdAt', 'current', 'handle', 'idleExpiresAt', 'lastSeen']);
      expect(s.handle).toMatch(/^[0-9a-f]{10}$/);
    }
  });

  it('two tabs share one session; a second device is separate and can be revoked immediately', async () => {
    const laptop = await setup();
    const tab2: Jar = { ...laptop };
    expect((await req('/api/overview', { jar: tab2 })).status).toBe(200);
    const phone = await login();
    const list = ((await (await req('/api/auth/sessions', { jar: laptop })).json()) as { sessions: { handle: string; current: boolean }[] }).sessions;
    const other = list.find((s) => !s.current)!;
    expect((await req(`/api/auth/sessions/${other.handle}`, { method: 'DELETE', jar: laptop })).status).toBe(200);
    expect((await req('/api/overview', { jar: phone })).status).toBe(401);
    expect((await req('/api/overview', { jar: tab2 })).status).toBe(200);
    expect((await req('/api/auth/sessions/0123456789', { method: 'DELETE', jar: laptop })).status).toBe(404);
  });

  it('revoke-others keeps only the current session', async () => {
    const me = await setup();
    const b = await login();
    const c = await login();
    const r = await req('/api/auth/sessions/revoke-others', { method: 'POST', jar: me, body: '{}' });
    expect(((await r.json()) as { revoked: number }).revoked).toBe(2);
    expect((await req('/api/overview', { jar: b })).status).toBe(401);
    expect((await req('/api/overview', { jar: c })).status).toBe(401);
    expect((await req('/api/overview', { jar: me })).status).toBe(200);
  });

  it('sessions survive a server restart (stored hashed in system.db)', async () => {
    const jar = await setup();
    system.close();
    make();
    expect((await req('/api/overview', { jar })).status).toBe(200);
  });

  it('idle sessions expire', async () => {
    const jar = await setup();
    system.db.prepare('UPDATE sessions SET last_seen = ?').run(Date.now() - SESSION_IDLE_MS - 1000);
    expect((await req('/api/overview', { jar })).status).toBe(401);
  });

  it('absolute expiry applies even to active sessions', async () => {
    const jar = await setup();
    system.db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1);
    expect((await req('/api/overview', { jar })).status).toBe(401);
  });

  it('stores only hashes of session tokens', async () => {
    const jar = await setup();
    const token = jar.cookie!.split('=')[1]!;
    const ids = system.db.prepare('SELECT id FROM sessions').all() as { id: string }[];
    expect(ids.some((r) => r.id === token)).toBe(false);
  });
});

describe('space authorization', () => {
  it('activating an unknown or path-like space id is refused', async () => {
    const jar = await setup();
    for (const id of ['nope', '..%2F..%2Fsystem', 'spc_../../x']) {
      expect((await req(`/api/spaces/${id}/activate`, { method: 'POST', jar, body: '{}' })).status, id).toBe(404);
    }
  });

  it('new data files are owner-only on POSIX', async () => {
    if (process.platform === 'win32') return;
    await setup();
    expect(statSync(join(dir, 'system.db')).mode & 0o077).toBe(0);
    expect(statSync(join(dir, 'spaces', 'showcase.db')).mode & 0o077).toBe(0);
    expect(statSync(dir).mode & 0o077).toBe(0);
  });
});

describe('encrypted backup over HTTP', () => {
  it('downloads an encrypted backup, rejects a wrong passphrase without creating a space, then restores', async () => {
    const jar = await setup();
    const r = await req('/api/backup/encrypted', { method: 'POST', jar, body: JSON.stringify({ passphrase: 'backup passphrase 123' }) });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-disposition')).toMatch(/\.encrypted\.json/);
    const enc = await r.json();
    expect(JSON.stringify(enc)).not.toMatch(/Meridian|Aurum|Salary/);
    const spacesBefore = system.spaces().length;
    const bad = await req('/api/backup/restore', { method: 'POST', jar, body: JSON.stringify({ name: 'X', backup: enc, passphrase: 'wrong passphrase!!' }) });
    expect(bad.status).toBe(400);
    const missing = await req('/api/backup/validate', { method: 'POST', jar, body: JSON.stringify(enc) });
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe('passphrase_required');
    expect(system.spaces().length).toBe(spacesBefore);
    const ok = await req('/api/backup/restore', { method: 'POST', jar, body: JSON.stringify({ name: 'Restored', backup: enc, passphrase: 'backup passphrase 123' }) });
    expect(ok.status).toBe(201);
    expect(system.spaces().length).toBe(spacesBefore + 1);
    const events = (await (await req('/api/events/recent', { jar })).json()) as { events: { type: string; payload: { encrypted?: boolean } }[] };
    expect(events.events.some((e) => e.type === 'backup.created' && e.payload.encrypted === true)).toBe(true);
  });
});
