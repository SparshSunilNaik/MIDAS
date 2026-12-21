/**
 * Reusable transaction templates. A template stores an operation *shape* (type, accounts,
 * optional amount and description). Using a template only pre-fills the composer — posting
 * always requires an explicit confirmation by the user.
 */
import { newId } from '../core/ids.ts';
import { LedgerError } from '../core/ledger.ts';
import type { Actor, Space } from './space.ts';
import { all, get, nowIso, run } from './sqlite.ts';

export interface Template {
  id: string;
  name: string;
  operation: Record<string, unknown>;
  createdAt: string;
  lastUsedAt: string | null;
  useCount: number;
}

interface Row {
  id: string;
  name: string;
  operation: string;
  created_at: string;
  last_used_at: string | null;
  use_count: number;
}
const map = (r: Row): Template => ({ id: r.id, name: r.name, operation: JSON.parse(r.operation), createdAt: r.created_at, lastUsedAt: r.last_used_at, useCount: r.use_count });

export function listTemplates(space: Space): Template[] {
  return all<Row>(space.db, 'SELECT * FROM templates ORDER BY use_count DESC, name').map(map);
}

export function createTemplate(space: Space, name: string, operation: Record<string, unknown>, actor: Actor = 'user'): Template {
  const n = name.trim();
  if (!n || n.length > 80) throw new LedgerError('invalid_name', 'Template name must be 1–80 characters');
  const count = get<{ n: number }>(space.db, 'SELECT COUNT(*) n FROM templates')!.n;
  if (count >= 200) throw new LedgerError('too_many_templates', 'At most 200 templates per space');
  const id = newId('tpl');
  run(space.db, 'INSERT INTO templates (id, name, operation, created_at) VALUES (?, ?, ?, ?)', id, n, JSON.stringify(operation), nowIso());
  space.audit(actor, 'template.created', 'template', id, { name: n });
  return map(get<Row>(space.db, 'SELECT * FROM templates WHERE id = ?', id)!);
}

export function touchTemplate(space: Space, id: string): void {
  run(space.db, 'UPDATE templates SET use_count = use_count + 1, last_used_at = ? WHERE id = ?', nowIso(), id);
}

export function deleteTemplate(space: Space, id: string, actor: Actor = 'user'): { deleted: boolean } {
  const r = run(space.db, 'DELETE FROM templates WHERE id = ?', id);
  if (r.changes) space.audit(actor, 'template.deleted', 'template', id, {});
  return { deleted: r.changes > 0 };
}
