/**
 * System store: local owner profile, sessions and the registry of finance spaces.
 * Lives in <dataDir>/system.db. Each space is a separate SQLite file in <dataDir>/spaces/.
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { newId, randomToken } from '../core/ids.ts';
import { isSupportedCurrency } from '../core/money.ts';
import { openSpace } from '../db/index.ts';
import type { Space } from '../db/space.ts';
import { all, type Db, get, nowIso, openDb, run } from '../db/sqlite.ts';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, keylen: number, opts: object) => Promise<Buffer>;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000;
export const SHOWCASE_ID = 'showcase';

export interface SpaceInfo {
  id: string;
  name: string;
  kind: 'showcase' | 'personal' | 'restored';
  baseCurrency: string;
  createdAt: string;
}

export interface SessionSummary {
  /** Short public handle (a hash of the stored session hash) — safe to display and to revoke by. */
  handle: string;
  current: boolean;
  createdAt: string;
  lastSeen: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  activeSpace: string;
}

export interface Session {
  id: string; // sha256 of the cookie token
  csrf: string;
  activeSpace: string;
  createdAt: number;
  lastSeen: number;
  expiresAt: number;
}

const SYSTEM_SCHEMA = `
  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    display_name TEXT NOT NULL,
    pw_hash TEXT NOT NULL,
    pw_salt TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    csrf TEXT NOT NULL,
    active_space TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS spaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    base_currency TEXT NOT NULL,
    file TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

/** MCP clients may open the fictional showcase, and any other space only after explicit owner opt-in. */
export function mcpAccessAllowed(system: SystemStore, spaceId: string): boolean {
  const info = system.spaceInfo(spaceId);
  if (!info) return false;
  return info.kind === 'showcase' || system.setting(`mcp.allow.${spaceId}`) === '1';
}

export class SystemStore {
  db: Db;
  dataDir: string;
  private open = new Map<string, Space>();

  constructor(dataDir: string) {
    this.dataDir = resolve(dataDir);
    mkdirSync(join(this.dataDir, 'spaces'), { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') {
      for (const d of [this.dataDir, join(this.dataDir, 'spaces')]) {
        try {
          chmodSync(d, 0o700); // owner-only, even if the folder pre-existed with looser permissions
        } catch {
          /* best effort */
        }
      }
    }
    this.db = openDb(join(this.dataDir, 'system.db'));
    this.db.exec(SYSTEM_SCHEMA);
  }

  close() {
    for (const s of this.open.values()) s.close();
    this.open.clear();
    this.db.close();
  }

  // ---------------------------------------------------------------- settings
  setting(key: string): string | null {
    return get<{ value: string }>(this.db, 'SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
  }
  setSetting(key: string, value: string) {
    run(this.db, 'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }

  // ---------------------------------------------------------------- profile
  hasProfile(): boolean {
    return !!get(this.db, 'SELECT id FROM profile WHERE id = 1');
  }

  profile(): { displayName: string; createdAt: string } | null {
    const p = get<{ display_name: string; created_at: string }>(this.db, 'SELECT display_name, created_at FROM profile WHERE id = 1');
    return p ? { displayName: p.display_name, createdAt: p.created_at } : null;
  }

  async createProfile(displayName: string, passphrase: string) {
    if (this.hasProfile()) throw new Error('Profile already exists');
    const salt = randomBytes(16);
    const hash = await scrypt(passphrase.normalize('NFKC'), salt, 32, SCRYPT);
    run(
      this.db,
      'INSERT INTO profile (id, display_name, pw_hash, pw_salt, created_at) VALUES (1, ?, ?, ?, ?)',
      displayName,
      hash.toString('hex'),
      salt.toString('hex'),
      nowIso(),
    );
  }

  async verifyPassphrase(passphrase: string): Promise<boolean> {
    const p = get<{ pw_hash: string; pw_salt: string }>(this.db, 'SELECT pw_hash, pw_salt FROM profile WHERE id = 1');
    if (!p) return false;
    const hash = await scrypt(passphrase.normalize('NFKC'), Buffer.from(p.pw_salt, 'hex'), 32, SCRYPT);
    const expected = Buffer.from(p.pw_hash, 'hex');
    return hash.length === expected.length && timingSafeEqual(hash, expected);
  }

  async changePassphrase(current: string, next: string): Promise<boolean> {
    if (!(await this.verifyPassphrase(current))) return false;
    const salt = randomBytes(16);
    const hash = await scrypt(next.normalize('NFKC'), salt, 32, SCRYPT);
    run(this.db, 'UPDATE profile SET pw_hash = ?, pw_salt = ? WHERE id = 1', hash.toString('hex'), salt.toString('hex'));
    run(this.db, 'DELETE FROM sessions'); // revoke every session
    return true;
  }

  // ---------------------------------------------------------------- sessions
  static hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  createSession(activeSpace: string): { token: string; session: Session } {
    const token = randomToken(32);
    const now = Date.now();
    const session: Session = {
      id: SystemStore.hashToken(token),
      csrf: randomToken(24),
      activeSpace,
      createdAt: now,
      lastSeen: now,
      expiresAt: now + SESSION_ABSOLUTE_MS,
    };
    run(
      this.db,
      'INSERT INTO sessions (id, csrf, active_space, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      session.id,
      session.csrf,
      session.activeSpace,
      session.createdAt,
      session.lastSeen,
      session.expiresAt,
    );
    run(this.db, 'DELETE FROM sessions WHERE expires_at < ? OR last_seen < ?', now, now - SESSION_IDLE_MS);
    return { token, session };
  }

  /** Look up a session by cookie token, enforcing idle and absolute expiry (sliding idle window). */
  session(token: string | undefined): Session | null {
    if (!token || token.length !== 64 || !/^[0-9a-f]+$/.test(token)) return null;
    const id = SystemStore.hashToken(token);
    const r = get<{ id: string; csrf: string; active_space: string; created_at: number; last_seen: number; expires_at: number }>(
      this.db,
      'SELECT * FROM sessions WHERE id = ?',
      id,
    );
    if (!r) return null;
    const now = Date.now();
    if (r.expires_at < now || r.last_seen + SESSION_IDLE_MS < now) {
      run(this.db, 'DELETE FROM sessions WHERE id = ?', id);
      return null;
    }
    if (now - r.last_seen > 60_000) run(this.db, 'UPDATE sessions SET last_seen = ? WHERE id = ?', now, id);
    return { id: r.id, csrf: r.csrf, activeSpace: r.active_space, createdAt: r.created_at, lastSeen: now, expiresAt: r.expires_at };
  }

  setActiveSpace(sessionId: string, spaceId: string) {
    run(this.db, 'UPDATE sessions SET active_space = ? WHERE id = ?', spaceId, sessionId);
  }

  deleteSession(sessionId: string) {
    run(this.db, 'DELETE FROM sessions WHERE id = ?', sessionId);
  }

  /**
   * Active (unexpired) sessions. Only a short public handle derived from the stored hash is
   * exposed — never the cookie token, the full hash or the CSRF secret.
   */
  listSessions(currentId: string): SessionSummary[] {
    const now = Date.now();
    run(this.db, 'DELETE FROM sessions WHERE expires_at < ? OR last_seen < ?', now, now - SESSION_IDLE_MS);
    return all<{ id: string; active_space: string; created_at: number; last_seen: number; expires_at: number }>(
      this.db,
      'SELECT id, active_space, created_at, last_seen, expires_at FROM sessions ORDER BY last_seen DESC',
    ).map((r) => ({
      handle: SystemStore.handle(r.id),
      current: r.id === currentId,
      createdAt: new Date(r.created_at).toISOString(),
      lastSeen: new Date(r.last_seen).toISOString(),
      idleExpiresAt: new Date(Math.min(r.last_seen + SESSION_IDLE_MS, r.expires_at)).toISOString(),
      absoluteExpiresAt: new Date(r.expires_at).toISOString(),
      activeSpace: r.active_space,
    }));
  }

  static handle(sessionId: string): string {
    return createHash('sha256').update(`handle:${sessionId}`).digest('hex').slice(0, 10);
  }

  /** Revoke the session with this public handle. Returns true if one was removed. */
  revokeSession(handle: string): boolean {
    if (!/^[0-9a-f]{10}$/.test(handle)) return false;
    const target = all<{ id: string }>(this.db, 'SELECT id FROM sessions').find((r) => SystemStore.handle(r.id) === handle);
    if (!target) return false;
    run(this.db, 'DELETE FROM sessions WHERE id = ?', target.id);
    return true;
  }

  revokeOtherSessions(currentId: string): number {
    return Number(run(this.db, 'DELETE FROM sessions WHERE id <> ?', currentId).changes);
  }

  // ---------------------------------------------------------------- spaces
  spaces(): SpaceInfo[] {
    return all<{ id: string; name: string; kind: SpaceInfo['kind']; base_currency: string; created_at: string }>(
      this.db,
      "SELECT * FROM spaces ORDER BY CASE kind WHEN 'showcase' THEN 0 ELSE 1 END, created_at",
    ).map((r) => ({ id: r.id, name: r.name, kind: r.kind, baseCurrency: r.base_currency, createdAt: r.created_at }));
  }

  spaceInfo(id: string): SpaceInfo | null {
    return this.spaces().find((s) => s.id === id) ?? null;
  }

  private fileFor(id: string): string {
    const r = get<{ file: string }>(this.db, 'SELECT file FROM spaces WHERE id = ?', id);
    if (!r) throw new Error('Unknown space');
    // file names are generated by us; re-validate to rule out path traversal
    if (!/^[a-z0-9_]+\.db$/i.test(r.file)) throw new Error('Invalid space file');
    return join(this.dataDir, 'spaces', r.file);
  }

  spacePath(id: string): string {
    return this.fileFor(id);
  }

  registerSpace(input: { id?: string; name: string; kind: SpaceInfo['kind']; baseCurrency: string }): SpaceInfo {
    if (!isSupportedCurrency(input.baseCurrency)) throw new Error('Unsupported currency');
    const id = input.id ?? newId('spc').toLowerCase();
    const file = `${id.replace(/[^a-z0-9_]/gi, '_')}.db`;
    run(
      this.db,
      'INSERT INTO spaces (id, name, kind, base_currency, file, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      input.name,
      input.kind,
      input.baseCurrency,
      file,
      nowIso(),
    );
    return this.spaceInfo(id)!;
  }

  renameSpace(id: string, name: string) {
    run(this.db, 'UPDATE spaces SET name = ? WHERE id = ?', name, id);
  }

  openSpace(id: string): Space {
    const cached = this.open.get(id);
    if (cached) return cached;
    const info = this.spaceInfo(id);
    if (!info) throw new Error('Unknown space');
    const s = openSpace(this.fileFor(id), info.baseCurrency);
    s.setMeta('space_kind', info.kind);
    this.open.set(id, s);
    return s;
  }

  /** Delete a space's database file entirely (used for showcase reset and explicit deletion). */
  destroySpace(id: string) {
    const path = this.fileFor(id);
    this.open.get(id)?.close();
    this.open.delete(id);
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(path + suffix)) rmSync(path + suffix);
    run(this.db, 'DELETE FROM spaces WHERE id = ?', id);
    run(this.db, 'UPDATE sessions SET active_space = ? WHERE active_space = ?', SHOWCASE_ID, id);
  }
}
