/**
 * MIDAS HTTP application: security middleware, authentication, spaces, and route groups.
 *
 * Security model (single-user local mode):
 *  - binds to loopback by default; Host header allow-list blocks DNS-rebinding attacks
 *  - owner passphrase (scrypt) → opaque session cookie (HttpOnly, SameSite=Strict), stored hashed
 *  - idle (12 h) and absolute (7 d) session expiry
 *  - every state-changing request needs the per-session CSRF token header, a JSON content type,
 *    and (when the browser sends one) a same-origin Origin header
 *  - strict Content-Security-Policy; no third-party origins
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { todayIn } from '../core/dates.ts';
import { isSupportedCurrency } from '../core/money.ts';
import { seedDemoReport } from '../ai/council.ts';
import { seedShowcase, seedStarterChart } from '../db/showcase.ts';
import { type AppEnv, body, type Ctx, errorResponse, HttpError, rateLimit } from './http.ts';
import { registerExtraRoutes } from './routes-extra.ts';
import { registerFinanceRoutes } from './routes-finance.ts';
import { SESSION_ABSOLUTE_MS, SHOWCASE_ID, SystemStore } from './system.ts';

export const COOKIE = 'midas_sid';

export interface AppOptions {
  system: SystemStore;
  port: number;
  /** Extra allowed Host values (e.g. a LAN name). Loopback names are always allowed. */
  allowedHosts?: string[];
  /** Extra allowed browser origins (e.g. the Vite dev server). */
  allowedOrigins?: string[];
  /** One-time code required to create the owner profile on first run. */
  setupCode: () => string | null;
  webDist?: string;
  timeZone?: string;
}

const PUBLIC_API = new Set(['/api/health', '/api/auth/state', '/api/auth/setup', '/api/auth/login']);

export function ensureShowcase(system: SystemStore, today: string) {
  if (!system.spaceInfo(SHOWCASE_ID)) {
    system.registerSpace({ id: SHOWCASE_ID, name: 'Aurelia Showcase', kind: 'showcase', baseCurrency: 'INR' });
  }
  const space = system.openSpace(SHOWCASE_ID);
  if (space.listEntries({ limit: 1 }).total === 0) {
    seedShowcase(space, today);
    seedDemoReport(space, today);
  }
  return space;
}

export function createApp(opts: AppOptions) {
  const { system } = opts;
  const app = new Hono<AppEnv>();
  const tz = opts.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  const today = () => todayIn(tz);

  const hosts = new Set<string>([
    `127.0.0.1:${opts.port}`,
    `localhost:${opts.port}`,
    `[::1]:${opts.port}`,
    ...(opts.allowedHosts ?? []),
  ]);
  const origins = new Set<string>([...[...hosts].map((h) => `http://${h}`), ...(opts.allowedOrigins ?? [])]);

  app.onError((err, c) => {
    const { status, body: b } = errorResponse(err);
    if (status >= 500) console.error('[midas] request failed:', c.req.method, c.req.path, (err as Error).message);
    return c.json(b, status as 400);
  });

  // ---------------------------------------------------------------- security headers & host check
  app.use('*', async (c, next) => {
    const host = c.req.header('host') ?? '';
    if (!hosts.has(host)) {
      return c.text('Host not allowed. MIDAS only answers on its configured local address.', 421);
    }
    await next();
    c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Frame-Options', 'DENY');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store');
  });

  // ---------------------------------------------------------------- API guard
  app.use('/api/*', async (c, next) => {
    const method = c.req.method;
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    const ip = getConnInfo(c).remote.address ?? 'local';
    if (mutating) {
      const origin = c.req.header('origin');
      if (origin && !origins.has(origin)) throw new HttpError(403, 'bad_origin', 'Cross-origin requests are not allowed');
      const site = c.req.header('sec-fetch-site');
      if (site && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'bad_origin', 'Cross-site requests are not allowed');
      rateLimit(`mut:${ip}`, 600, 60_000);
    }
    c.set('system', system);
    if (PUBLIC_API.has(c.req.path)) return next();
    const session = system.session(getCookie(c, COOKIE));
    if (!session) throw new HttpError(401, 'unauthenticated', 'Please sign in to MIDAS');
    if (mutating && c.req.header('x-midas-csrf') !== session.csrf) {
      throw new HttpError(403, 'csrf', 'Missing or invalid CSRF token. Reload the page and try again.');
    }
    let info = system.spaceInfo(session.activeSpace);
    if (!info) {
      system.setActiveSpace(session.id, SHOWCASE_ID);
      info = system.spaceInfo(SHOWCASE_ID)!;
    }
    c.set('session', session);
    c.set('spaceInfo', info);
    c.set('space', system.openSpace(info.id));
    return next();
  });

  // body size limits (imports / restores are larger)
  app.use('/api/imports/*', bodyLimit({ maxSize: 3 * 1024 * 1024, onError: () => { throw new HttpError(413, 'too_large', 'File too large (max 2 MB)'); } }));
  app.use('/api/backup/*', bodyLimit({ maxSize: 60 * 1024 * 1024, onError: () => { throw new HttpError(413, 'too_large', 'Backup too large'); } }));
  app.use('/api/*', async (c, next) => {
    if (c.req.path.startsWith('/api/imports/') || c.req.path.startsWith('/api/backup/')) return next();
    return bodyLimit({ maxSize: 256 * 1024, onError: () => { throw new HttpError(413, 'too_large', 'Request too large'); } })(c, next);
  });

  // ---------------------------------------------------------------- auth
  app.get('/api/health', (c) => c.json({ ok: true, app: 'midas', version: process.env.npm_package_version ?? 'dev' }));

  app.get('/api/auth/state', (c) => {
    const session = system.session(getCookie(c, COOKIE));
    const profile = system.profile();
    return c.json({
      needsSetup: !profile,
      authenticated: !!session,
      displayName: session ? (profile?.displayName ?? null) : null,
      csrf: session?.csrf ?? null,
      activeSpace: session ? session.activeSpace : null,
      spaces: session ? system.spaces() : [],
      timeZone: tz,
      today: today(),
    });
  });

  const startSession = (c: Ctx, spaceId: string) => {
    const { token, session } = system.createSession(spaceId);
    setCookie(c, COOKIE, token, {
      httpOnly: true,
      sameSite: 'Strict',
      path: '/',
      secure: new URL(c.req.url).protocol === 'https:',
      maxAge: Math.floor(SESSION_ABSOLUTE_MS / 1000),
    });
    return session;
  };

  app.post('/api/auth/setup', async (c) => {
    const ip = getConnInfo(c).remote.address ?? 'local';
    rateLimit(`setup:${ip}`, 10, 5 * 60_000);
    const b = await body(
      c,
      z.object({
        setupCode: z.string().min(1).max(64),
        displayName: z.string().trim().min(1).max(60),
        passphrase: z.string().min(10, 'Passphrase must be at least 10 characters').max(256),
      }),
    );
    if (system.hasProfile()) throw new HttpError(409, 'already_setup', 'MIDAS is already set up. Please sign in.');
    const code = opts.setupCode();
    if (!code || b.setupCode.trim() !== code) {
      throw new HttpError(403, 'bad_setup_code', 'Setup code does not match the one printed in the terminal that started MIDAS');
    }
    await system.createProfile(b.displayName, b.passphrase);
    const session = startSession(c, SHOWCASE_ID);
    return c.json({ ok: true, csrf: session.csrf });
  });

  app.post('/api/auth/login', async (c) => {
    const ip = getConnInfo(c).remote.address ?? 'local';
    rateLimit(`login:${ip}`, 10, 5 * 60_000);
    const b = await body(c, z.object({ passphrase: z.string().min(1).max(256) }));
    if (!system.hasProfile()) throw new HttpError(409, 'needs_setup', 'MIDAS has not been set up yet');
    if (!(await system.verifyPassphrase(b.passphrase))) {
      await new Promise((r) => setTimeout(r, 400));
      throw new HttpError(401, 'bad_credentials', 'That passphrase is not correct');
    }
    // never keep a pre-existing session alive across a sign-in (defence against session fixation)
    const prior = system.session(getCookie(c, COOKIE));
    if (prior) system.deleteSession(prior.id);
    const last = system.setting('last_space');
    const session = startSession(c, last && system.spaceInfo(last) ? last : SHOWCASE_ID);
    return c.json({ ok: true, csrf: session.csrf });
  });

  app.get('/api/auth/sessions', (c) => c.json({ sessions: system.listSessions(c.get('session').id) }));

  app.delete('/api/auth/sessions/:handle', (c) => {
    const handle = c.req.param('handle');
    const mine = SystemStore.handle(c.get('session').id) === handle;
    if (!system.revokeSession(handle)) throw new HttpError(404, 'not_found', 'Session not found (it may already have expired)');
    if (mine) deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true, signedOut: mine });
  });

  app.post('/api/auth/sessions/revoke-others', (c) => c.json({ ok: true, revoked: system.revokeOtherSessions(c.get('session').id) }));

  app.post('/api/auth/logout', (c) => {
    system.deleteSession(c.get('session').id);
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  app.post('/api/auth/passphrase', async (c) => {
    rateLimit(`pw:${c.get('session').id}`, 5, 5 * 60_000);
    const b = await body(c, z.object({ current: z.string().min(1).max(256), next: z.string().min(10).max(256) }));
    if (!(await system.changePassphrase(b.current, b.next))) throw new HttpError(401, 'bad_credentials', 'Current passphrase is not correct');
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true, signedOut: true });
  });

  // ---------------------------------------------------------------- spaces
  app.get('/api/spaces', (c) => c.json({ spaces: system.spaces(), active: c.get('spaceInfo') }));

  app.post('/api/spaces', async (c) => {
    const b = await body(
      c,
      z.object({
        name: z.string().trim().min(1).max(60),
        baseCurrency: z.string().refine(isSupportedCurrency, 'Unsupported currency'),
        template: z.enum(['starter', 'empty']).default('starter'),
      }),
    );
    const info = system.registerSpace({ name: b.name, kind: 'personal', baseCurrency: b.baseCurrency });
    const space = system.openSpace(info.id);
    space.setMeta('base_currency', b.baseCurrency);
    space.setMeta('city_name', b.name);
    if (b.template === 'starter') seedStarterChart(space);
    space.audit('user', 'space.created', 'space', info.id, { name: b.name, baseCurrency: b.baseCurrency, template: b.template });
    system.setActiveSpace(c.get('session').id, info.id);
    system.setSetting('last_space', info.id);
    return c.json({ space: info }, 201);
  });

  app.post('/api/spaces/:id/activate', (c) => {
    const id = c.req.param('id');
    if (!system.spaceInfo(id)) throw new HttpError(404, 'not_found', 'Space not found');
    system.setActiveSpace(c.get('session').id, id);
    system.setSetting('last_space', id);
    return c.json({ ok: true, active: system.spaceInfo(id) });
  });

  app.patch('/api/spaces/:id', async (c) => {
    const id = c.req.param('id');
    const b = await body(c, z.object({ name: z.string().trim().min(1).max(60) }));
    if (!system.spaceInfo(id)) throw new HttpError(404, 'not_found', 'Space not found');
    system.renameSpace(id, b.name);
    system.openSpace(id).setMeta('city_name', b.name);
    return c.json({ space: system.spaceInfo(id) });
  });

  app.post('/api/spaces/showcase/reset', async (c) => {
    await body(c, z.object({ confirm: z.literal(true) }));
    system.destroySpace(SHOWCASE_ID);
    ensureShowcase(system, today());
    system.setActiveSpace(c.get('session').id, SHOWCASE_ID);
    return c.json({ ok: true });
  });

  app.delete('/api/spaces/:id', async (c) => {
    const id = c.req.param('id');
    const info = system.spaceInfo(id);
    if (!info) throw new HttpError(404, 'not_found', 'Space not found');
    if (info.kind === 'showcase') throw new HttpError(400, 'showcase', 'Use reset for the showcase');
    const b = await body(c, z.object({ confirmName: z.string() }));
    if (b.confirmName !== info.name) throw new HttpError(400, 'confirm_mismatch', 'Type the space name exactly to confirm deletion');
    system.destroySpace(id);
    return c.json({ ok: true });
  });

  registerFinanceRoutes(app, { today });
  registerExtraRoutes(app, { today, system });

  app.all('/api/*', () => {
    throw new HttpError(404, 'not_found', 'Unknown API endpoint');
  });

  // ---------------------------------------------------------------- static web app
  const dist = resolve(opts.webDist ?? join(import.meta.dirname, '../../web/dist'));
  if (existsSync(join(dist, 'index.html'))) {
    const indexHtml = readFileSync(join(dist, 'index.html'), 'utf8');
    app.use(
      '/assets/*',
      serveStatic({
        root: dist,
        onFound: (_p, c) => {
          c.header('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
    );
    app.use('*', serveStatic({ root: dist }));
    app.get('*', (c) => c.html(indexHtml));
  } else {
    app.get('*', (c) =>
      c.text('MIDAS web assets are not built yet. Run `npm run build` (or `npm start`, which builds automatically).', 503),
    );
  }

  return app;
}
