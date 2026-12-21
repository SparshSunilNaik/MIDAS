/**
 * AI write proposals. Assistants (MCP clients, local models, the deterministic analyst) can only
 * *propose* financial changes. A proposal is validated when created, stored as `pending`, and
 * executed only when the authorised owner approves it — through exactly the same domain engine
 * as ordinary operations. Nothing here edits history: re-categorisation is a reversal plus a
 * corrected entry.
 */
import { z } from 'zod';
import { newId } from '../core/ids.ts';
import { type JournalDraft, LedgerError, operationToDraft, validateDraft } from '../core/ledger.ts';
import { setBudget } from '../db/planning.ts';
import type { Actor, Space } from '../db/space.ts';
import { all, get, nowIso, run, tx } from '../db/sqlite.ts';
import { amountFor } from '../server/http.ts';
import { OperationSchema, toOperation } from '../server/routes-finance.ts';
import type { ProposalInput } from './report.ts';

export type ProposalKind = 'post_entry' | 'recategorize' | 'budget';
export type ProposalStatus = 'pending' | 'approved' | 'rejected' | 'failed';

export interface Proposal {
  id: string;
  createdAt: string;
  origin: string;
  kind: ProposalKind;
  payload: Record<string, unknown>;
  rationale: string | null;
  status: ProposalStatus;
  decidedAt: string | null;
  result: Record<string, unknown> | null;
  /** Human-readable one-line description computed from validated data. */
  preview: string;
}

interface Row {
  id: string;
  created_at: string;
  origin: string;
  kind: ProposalKind;
  payload: string;
  rationale: string | null;
  status: ProposalStatus;
  decided_at: string | null;
  result: string | null;
}

const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM');

/** Validate a proposal input against live data WITHOUT writing anything. Returns a normalised payload + preview. */
export function validateProposal(space: Space, input: ProposalInput): { kind: ProposalKind; payload: Record<string, unknown>; preview: string } {
  switch (input.kind) {
    case 'post_entry': {
      const o = OperationSchema.parse(input.operation);
      const op = toOperation(space, o);
      if (op.type === 'opening') throw new LedgerError('not_allowed', 'Assistants cannot propose opening balances');
      const draft = operationToDraft(op, space.accountMap());
      validateDraft(draft, space.accountMap());
      return { kind: 'post_entry', payload: { operation: o }, preview: `Record ${o.type}: ${o.description} — ${o.amount} on ${o.date}` };
    }
    case 'recategorize': {
      const { original, catLine, newCat } = recategorizePlan(space, input.entryId, input.newCategoryId);
      return {
        kind: 'recategorize',
        payload: { entryId: original.id, newCategoryId: newCat.id },
        preview: `Re-categorise "${original.description}" (${original.date}) from ${catLine.accountName} to ${newCat.name}`,
      };
    }
    case 'budget': {
      const cat = space.account(input.categoryId);
      if (cat?.type !== 'expense') throw new LedgerError('invalid_category', 'Budgets apply to expense categories');
      zMonth.parse(input.month);
      const amount = amountFor(input.amount, cat.currency);
      if (amount < 0) throw new LedgerError('invalid_amount', 'Budget cannot be negative');
      return {
        kind: 'budget',
        payload: { categoryId: cat.id, month: input.month, amount: input.amount, rollover: input.rollover },
        preview: `Set ${cat.name} budget from ${input.month} to ${input.amount} ${cat.currency}${input.rollover ? ' (rollover)' : ''}`,
      };
    }
  }
}

function recategorizePlan(space: Space, entryId: string, newCategoryId: string) {
  const original = space.entry(entryId);
  if (!original) throw new LedgerError('not_found', 'Entry not found');
  if (original.reversesId) throw new LedgerError('not_allowed', 'Reversal entries cannot be re-categorised');
  if (original.reversedById) throw new LedgerError('already_reversed', 'This entry has already been reversed');
  const catLines = original.lines.filter((l) => l.accountType === 'income' || l.accountType === 'expense');
  if (catLines.length !== 1) throw new LedgerError('not_supported', 'Only entries with exactly one income or expense line can be re-categorised');
  const catLine = catLines[0]!;
  const newCat = space.account(newCategoryId);
  if (!newCat || newCat.archived) throw new LedgerError('unknown_account', 'Unknown or archived category');
  if (newCat.type !== catLine.accountType) throw new LedgerError('wrong_account_type', `New category must be an ${catLine.accountType} category`);
  if (newCat.currency !== original.currency) throw new LedgerError('currency_mismatch', 'Category currency differs from the entry');
  if (newCat.id === catLine.accountId) throw new LedgerError('no_change', 'Entry already uses that category');
  return { original, catLine, newCat };
}

export function createProposal(
  space: Space,
  input: ProposalInput,
  opts: { origin: string; actor?: Actor },
): Proposal {
  const v = validateProposal(space, input);
  const id = newId('prop');
  const rationale = input.rationale?.trim() || null;
  tx(space.db, () => {
    run(
      space.db,
      "INSERT INTO ai_proposals (id, created_at, origin, kind, payload, rationale, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')",
      id,
      nowIso(),
      opts.origin.slice(0, 80),
      v.kind,
      JSON.stringify({ ...v.payload, preview: v.preview }),
      rationale,
    );
    space.audit(opts.actor ?? 'system', 'proposal.created', 'ai_proposal', id, { origin: opts.origin, kind: v.kind, preview: v.preview });
    space.emit('ai.proposal', null, { proposalId: id, status: 'pending', description: v.preview, provider: opts.origin });
  });
  return getProposal(space, id)!;
}

function mapRow(r: Row): Proposal {
  const payload = JSON.parse(r.payload) as Record<string, unknown>;
  const preview = typeof payload.preview === 'string' ? payload.preview : r.kind;
  return {
    id: r.id,
    createdAt: r.created_at,
    origin: r.origin,
    kind: r.kind,
    payload,
    rationale: r.rationale,
    status: r.status,
    decidedAt: r.decided_at,
    result: r.result ? (JSON.parse(r.result) as Record<string, unknown>) : null,
    preview,
  };
}

export function getProposal(space: Space, id: string): Proposal | null {
  const r = get<Row>(space.db, 'SELECT * FROM ai_proposals WHERE id = ?', id);
  return r ? mapRow(r) : null;
}

export function listProposals(space: Space, opts: { status?: ProposalStatus; limit?: number } = {}): Proposal[] {
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
  const rows = opts.status
    ? all<Row>(space.db, 'SELECT * FROM ai_proposals WHERE status = ? ORDER BY created_at DESC LIMIT ?', opts.status, limit)
    : all<Row>(space.db, 'SELECT * FROM ai_proposals ORDER BY created_at DESC LIMIT ?', limit);
  return rows.map(mapRow);
}

/** Execute an approved proposal through the ordinary domain engine. Throws on any validation failure. */
function execute(space: Space, p: Proposal, actor: Actor): Record<string, unknown> {
  switch (p.kind) {
    case 'post_entry': {
      const o = OperationSchema.parse(p.payload.operation);
      const op = toOperation(space, o);
      if (op.type === 'opening') throw new LedgerError('not_allowed', 'Assistants cannot propose opening balances');
      const r = space.postOperation(op, { source: 'ai_proposal', actor, proposalId: p.id, idempotencyKey: `proposal:${p.id}` });
      return { entryId: r.entry.id, eventId: r.event?.id ?? null };
    }
    case 'recategorize': {
      const { original, catLine, newCat } = recategorizePlan(space, String(p.payload.entryId), String(p.payload.newCategoryId));
      const rev = space.reverse(original.id, {
        date: original.date,
        reason: `Re-categorised to ${newCat.name} (proposal ${p.id})`,
        idempotencyKey: `proposal:${p.id}:reversal`,
        actor,
      });
      const draft: JournalDraft = {
        date: original.date,
        description: original.description,
        payee: original.payee,
        memo: `Re-categorised from ${catLine.accountName} (proposal ${p.id})`,
        kind: original.kind,
        currency: original.currency,
        lines: original.lines.map((l) => ({ accountId: l.id === catLine.id ? newCat.id : l.accountId, amount: l.amount, memo: l.memo })),
      };
      const corrected = space.post(draft, { source: 'ai_proposal', actor, proposalId: p.id, idempotencyKey: `proposal:${p.id}:corrected` });
      return { reversalId: rev.entry.id, correctedEntryId: corrected.entry.id };
    }
    case 'budget': {
      const cat = space.account(String(p.payload.categoryId));
      if (!cat) throw new LedgerError('unknown_account', 'Category no longer exists');
      const st = setBudget(
        space,
        { categoryId: cat.id, month: String(p.payload.month), amount: amountFor(String(p.payload.amount), cat.currency), rollover: !!p.payload.rollover },
        actor,
      );
      return { categoryId: st.categoryId, month: st.month, available: st.available };
    }
  }
}

/**
 * Approve or reject a pending proposal. Approval runs inside a savepoint: either everything the
 * proposal does commits, or nothing does and the proposal is marked `failed` with the reason.
 */
export function decideProposal(space: Space, id: string, decision: 'approve' | 'reject', actor: Actor = 'user'): Proposal {
  return tx(space.db, () => {
    const p = getProposal(space, id);
    if (!p) throw new LedgerError('not_found', 'Proposal not found');
    if (p.status !== 'pending') throw new LedgerError('already_decided', `Proposal was already ${p.status}`);
    let status: ProposalStatus;
    let result: Record<string, unknown>;
    if (decision === 'reject') {
      status = 'rejected';
      result = { decidedBy: actor };
    } else {
      try {
        result = tx(space.db, () => execute(space, p, actor === 'user' ? 'ai-approved' : actor));
        status = 'approved';
      } catch (e) {
        status = 'failed';
        result = { error: (e as Error).message, code: (e as LedgerError).code ?? 'error' };
      }
    }
    run(space.db, 'UPDATE ai_proposals SET status = ?, decided_at = ?, result = ? WHERE id = ?', status, nowIso(), JSON.stringify(result), id);
    space.audit(actor, `proposal.${status}`, 'ai_proposal', id, { kind: p.kind, origin: p.origin, result });
    space.emit('proposal.decided', (result.entryId as string) ?? (result.correctedEntryId as string) ?? null, {
      proposalId: id,
      status,
      description: `${p.preview} — ${status}`,
      provider: p.origin,
    });
    return getProposal(space, id)!;
  });
}
