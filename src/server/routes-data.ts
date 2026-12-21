/** CSV import, CSV/JSON export, and backup/restore routes. */
import type { Hono } from 'hono';
import { z } from 'zod';
import { guessMapping, parseCsv } from '../core/csv.ts';
import { backupFileName, createBackup, decryptBackup, encryptBackup, isEncryptedBackup, restoreBackup, serializeBackup, validateBackup } from '../db/backup.ts';
import { exportAccountsCsv, exportFileName, exportJournalCsv, exportJournalJson } from '../db/exports.ts';
import { commitImport, importRows, listImports, PreviewInputSchema, previewImport, rollbackImport } from '../db/imports.ts';
import { type AppEnv, body, type Ctx, HttpError, idempotencyKey, query, rateLimit, zDate } from './http.ts';
import type { SystemStore } from './system.ts';

export function registerDataRoutes(app: Hono<AppEnv>, ctx: { today: () => string; system: SystemStore }) {
  const { system } = ctx;

  // ---------------------------------------------------------------- imports
  app.post('/api/imports/inspect', async (c) => {
    const b = await body(c, z.object({ text: z.string() }));
    const parsed = parseCsv(b.text);
    return c.json({
      headers: parsed.headers,
      sample: parsed.rows.slice(0, 8),
      rowCount: parsed.rows.length,
      rowErrors: [...parsed.rowErrors.entries()].slice(0, 50).map(([row, message]) => ({ row, message })),
      guess: guessMapping(parsed.headers, parsed.rows.slice(0, 20)),
    });
  });

  app.post('/api/imports/preview', async (c) => {
    const b = await body(c, PreviewInputSchema);
    return c.json(previewImport(c.get('space'), b));
  });

  app.post('/api/imports/commit', async (c) => {
    const b = await body(c, PreviewInputSchema.extend({ confirm: z.literal(true), skipDuplicates: z.boolean().default(true) }));
    const { confirm, skipDuplicates, ...input } = b;
    const r = commitImport(c.get('space'), input, { confirm, skipDuplicates, idempotencyKey: idempotencyKey(c), actor: 'user' });
    const event = r.eventId ? c.get('space').getEvent(r.eventId) : null;
    return c.json({ ...r, event }, r.replayed ? 200 : 201);
  });

  app.get('/api/imports', (c) => c.json({ imports: listImports(c.get('space')) }));

  app.get('/api/imports/:id/rows', (c) => c.json({ rows: importRows(c.get('space'), c.req.param('id')) }));

  app.post('/api/imports/:id/rollback', async (c) => {
    const b = await body(c, z.object({ reason: z.string().max(300).optional() }));
    const r = rollbackImport(c.get('space'), c.req.param('id'), { actor: 'user', reason: b.reason });
    return c.json({ ...r, event: c.get('space').getEvent(r.eventId) });
  });

  // ---------------------------------------------------------------- exports
  const range = z.object({ from: zDate.optional(), to: zDate.optional() });

  app.get('/api/export/journal.csv', (c) => {
    const q = query(c, range);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${exportFileName('journal', 'csv')}"`);
    return c.body(exportJournalCsv(c.get('space'), q));
  });

  app.get('/api/export/accounts.csv', (c) => {
    const q = query(c, z.object({ asOf: zDate.optional() }));
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${exportFileName('accounts', 'csv')}"`);
    return c.body(exportAccountsCsv(c.get('space'), q.asOf ?? null));
  });

  app.get('/api/export/journal.json', (c) => {
    const q = query(c, range);
    c.header('Content-Disposition', `attachment; filename="${exportFileName('journal', 'json')}"`);
    return c.json(exportJournalJson(c.get('space'), q));
  });

  // ---------------------------------------------------------------- backup & restore
  const backupDone = (c: Ctx, checksum: string, encrypted: boolean) => {
    const space = c.get('space');
    space.audit('user', 'backup.created', 'space', c.get('spaceInfo').id, { checksum, encrypted });
    space.emit('backup.created', null, { description: `Backup created${encrypted ? ' (encrypted)' : ''}`, encrypted });
  };

  /** Plaintext backup (contains readable financial records — the UI warns before download). */
  app.get('/api/backup', (c) => {
    const b = createBackup(c.get('space'));
    backupDone(c, b.checksum, false);
    c.header('Content-Type', 'application/json; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${backupFileName()}"`);
    return c.body(serializeBackup(b));
  });

  /** Passphrase-encrypted backup (scrypt + AES-256-GCM). POST because the request carries a secret. */
  app.post('/api/backup/encrypted', async (c) => {
    rateLimit(`bkenc:${c.get('session').id}`, 20, 5 * 60_000);
    const b = await body(c, z.object({ passphrase: z.string().min(10, 'Backup passphrase must be at least 10 characters').max(256) }));
    const backup = createBackup(c.get('space'));
    const enc = encryptBackup(backup, b.passphrase);
    backupDone(c, backup.checksum, true);
    c.header('Content-Type', 'application/json; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${backupFileName().replace(/\.json$/, '.encrypted.json')}"`);
    return c.body(JSON.stringify(enc));
  });

  /** Accepts either a raw backup object, or {backup, passphrase?} for encrypted files. */
  const unwrap = (c: Ctx, raw: unknown): { backup: unknown; encrypted: boolean } => {
    const r = raw as { format?: unknown; backup?: unknown; passphrase?: unknown } | null;
    const inner = r && typeof r === 'object' && 'format' in r ? r : (r?.backup ?? null);
    if (isEncryptedBackup(inner)) {
      const pass = typeof r?.passphrase === 'string' ? r.passphrase : '';
      if (!pass) throw new HttpError(400, 'passphrase_required', 'This backup is encrypted — enter its passphrase');
      rateLimit(`bkdec:${c.get('session').id}`, 10, 5 * 60_000);
      return { backup: decryptBackup(inner, pass), encrypted: true };
    }
    return { backup: inner, encrypted: false };
  };

  const readJson = async (c: Ctx) => {
    const ct = c.req.header('content-type') ?? '';
    if (!ct.startsWith('application/json')) throw new HttpError(415, 'unsupported_media_type', 'Expected application/json');
    return c.req.json().catch(() => {
      throw new HttpError(400, 'invalid_json', 'Backup is not valid JSON');
    });
  };

  app.post('/api/backup/validate', async (c) => {
    const { backup, encrypted } = unwrap(c, await readJson(c));
    const v = validateBackup(backup);
    return c.json({ ok: true, encrypted, stats: v.stats, createdAt: v.backup.createdAt, baseCurrency: v.backup.baseCurrency });
  });

  /** Restore ALWAYS creates a brand-new space; it never overwrites an existing one. */
  app.post('/api/backup/restore', async (c) => {
    const raw = (await readJson(c)) as { name?: unknown };
    const name = z.string().trim().min(1).max(60).parse(raw?.name ?? 'Restored space');
    const { backup } = unwrap(c, raw);
    const v = validateBackup(backup);
    const info = system.registerSpace({ name, kind: 'restored', baseCurrency: v.backup.baseCurrency });
    try {
      const result = restoreBackup(backup, system.spacePath(info.id));
      return c.json({ space: info, result }, 201);
    } catch (e) {
      system.destroySpace(info.id);
      throw e;
    }
  });
}
