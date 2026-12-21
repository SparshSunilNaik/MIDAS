/**
 * AI Council job runner. Records honest, timestamped stages for every task: each deterministic
 * tool call, the model call (if any), validation, and proposal creation. Nothing here posts to
 * the ledger; suggested changes become pending proposals that need owner approval.
 */
import { newId } from '../core/ids.ts';
import type { Space } from '../db/space.ts';
import { all, get, nowIso, run } from '../db/sqlite.ts';
import { Evidence, evidenceToolsFor, runAnalyst, type Stage } from './analyst.ts';
import { buildEvidencePack, DEFAULT_TIMEOUT_MS, OllamaClient, type OllamaError, SYSTEM_PROMPT, ungroundedNumbers } from './ollama.ts';
import { createProposal } from './proposals.ts';
import { type AnalystTask, DISCLAIMER, type ModelReport, type ProposalInput, type Report, ReportSchema, TASK_LABEL, type TaskParams } from './report.ts';

export type Provider = 'analyst' | 'ollama';
export type ReportStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'invalid_output';

export interface ReportRecord {
  id: string;
  createdAt: string;
  provider: Provider;
  model: string | null;
  task: AnalystTask;
  taskLabel: string;
  status: ReportStatus;
  report: Report | null;
  stages: Stage[];
  proposalIds: string[];
  rejectedSuggestions: { suggestion: unknown; reason: string }[];
  grounding: { checked: boolean; ungrounded: string[] } | null;
  params: TaskParams;
  error: string | null;
  rawPreview: string | null;
  durationMs: number | null;
  evidenceTools: string[];
  demo: boolean;
}

interface Row {
  id: string;
  created_at: string;
  provider: string;
  model: string | null;
  task: string;
  status: string;
  report: string | null;
  evidence: string | null;
  error: string | null;
  duration_ms: number | null;
}

const controllers = new Map<string, AbortController>();

function mapRow(r: Row): ReportRecord {
  const body = r.report ? (JSON.parse(r.report) as Partial<ReportRecord> & { report?: Report | null }) : {};
  const ev = r.evidence ? (JSON.parse(r.evidence) as { tools?: string[] }) : {};
  return {
    id: r.id,
    createdAt: r.created_at,
    provider: (r.provider === 'ollama' ? 'ollama' : 'analyst') as Provider,
    model: r.model,
    task: r.task as AnalystTask,
    taskLabel: TASK_LABEL[r.task as AnalystTask] ?? r.task,
    status: r.status as ReportStatus,
    report: body.report ?? null,
    stages: body.stages ?? [],
    proposalIds: body.proposalIds ?? [],
    rejectedSuggestions: body.rejectedSuggestions ?? [],
    grounding: body.grounding ?? null,
    params: body.params ?? {},
    error: r.error,
    rawPreview: body.rawPreview ?? null,
    durationMs: r.duration_ms,
    evidenceTools: ev.tools ?? [],
    demo: r.provider === 'demo' || !!body.demo,
  };
}

export function getReport(space: Space, id: string): ReportRecord | null {
  const r = get<Row>(space.db, 'SELECT * FROM ai_reports WHERE id = ?', id);
  return r ? mapRow(r) : null;
}

export function listReports(space: Space, limit = 30): ReportRecord[] {
  // Any 'running' report without a live controller in this process and older than the timeout was interrupted.
  const cutoff = new Date(Date.now() - DEFAULT_TIMEOUT_MS - 30_000).toISOString();
  for (const r of all<{ id: string; created_at: string }>(space.db, "SELECT id, created_at FROM ai_reports WHERE status = 'running'")) {
    if (!controllers.has(r.id) && r.created_at < cutoff) {
      run(space.db, "UPDATE ai_reports SET status = 'failed', error = ? WHERE id = ?", 'Interrupted (MIDAS restarted while the task was running)', r.id);
    }
  }
  return all<Row>(space.db, 'SELECT * FROM ai_reports ORDER BY created_at DESC LIMIT ?', Math.min(Math.max(limit, 1), 200)).map(mapRow);
}

function save(space: Space, id: string, rec: Partial<ReportRecord>, status: ReportStatus, error: string | null, durationMs: number | null, evidenceTools: string[]) {
  run(
    space.db,
    'UPDATE ai_reports SET status = ?, report = ?, evidence = ?, error = ?, duration_ms = ? WHERE id = ?',
    status,
    JSON.stringify({
      report: rec.report ?? null,
      stages: rec.stages ?? [],
      proposalIds: rec.proposalIds ?? [],
      rejectedSuggestions: rec.rejectedSuggestions ?? [],
      grounding: rec.grounding ?? null,
      params: rec.params ?? {},
      rawPreview: rec.rawPreview ?? null,
    }),
    JSON.stringify({ tools: evidenceTools }),
    error,
    durationMs,
    id,
  );
}

function finish(space: Space, rec: ReportRecord) {
  space.audit('system', `ai.report.${rec.status}`, 'ai_report', rec.id, { provider: rec.provider, model: rec.model, task: rec.task, proposals: rec.proposalIds.length });
  space.emit('ai.report', null, {
    reportId: rec.id,
    provider: rec.provider === 'ollama' ? `ollama:${rec.model}` : 'analyst',
    status: rec.status,
    description: `${rec.taskLabel} — ${rec.status === 'completed' ? (rec.report?.title ?? 'report ready') : rec.status.replace('_', ' ')}`,
  });
}

/** Turn suggested proposals into validated pending proposals; record (not hide) the rejected ones. */
function materialiseProposals(space: Space, suggestions: ProposalInput[], origin: string, stages: Stage[]) {
  const ids: string[] = [];
  const rejected: { suggestion: unknown; reason: string }[] = [];
  const t0 = performance.now();
  for (const s of suggestions) {
    try {
      ids.push(createProposal(space, s, { origin, actor: 'system' }).id);
    } catch (e) {
      rejected.push({ suggestion: s, reason: (e as Error).message });
    }
  }
  if (suggestions.length) stages.push({ stage: 'proposals', at: nowIso(), ms: Math.round(performance.now() - t0), ok: true, detail: `${ids.length} pending, ${rejected.length} rejected by validation` });
  return { ids, rejected };
}

function createRow(space: Space, provider: Provider, model: string | null, task: AnalystTask): string {
  const id = newId('rpt');
  run(space.db, "INSERT INTO ai_reports (id, created_at, provider, model, task, status) VALUES (?, ?, ?, ?, ?, 'running')", id, nowIso(), provider, model, task);
  return id;
}

/** Deterministic analyst: synchronous, no model, always available. */
export function runAnalystTask(space: Space, task: AnalystTask, params: TaskParams, today: string): ReportRecord {
  const id = createRow(space, 'analyst', null, task);
  const t0 = performance.now();
  const ev = new Evidence({ space, today, origin: 'analyst', actor: 'system', emitEvents: false });
  try {
    const raw = runAnalyst(space, task, params, ev);
    const report = ReportSchema.parse(raw);
    ev.stages.push({ stage: 'compose', at: nowIso(), ms: 0, ok: true, detail: 'deterministic report composed from tool output' });
    const { ids, rejected } = materialiseProposals(space, report.proposals, 'analyst', ev.stages);
    save(space, id, { report, stages: ev.stages, proposalIds: ids, rejectedSuggestions: rejected, params }, 'completed', null, Math.round(performance.now() - t0), [...new Set(ev.outputs.map((o) => o.tool))]);
  } catch (e) {
    save(space, id, { stages: ev.stages, params }, 'failed', (e as Error).message, Math.round(performance.now() - t0), [...new Set(ev.outputs.map((o) => o.tool))]);
  }
  const rec = getReport(space, id)!;
  finish(space, rec);
  return rec;
}

function fromModel(m: ModelReport): { report: Report; suggestions: ProposalInput[] } {
  const suggestions: ProposalInput[] = [];
  for (const p of m.proposals) {
    if (p.kind === 'budget' && p.categoryId && p.month && p.amount) {
      suggestions.push({ kind: 'budget', categoryId: p.categoryId, month: p.month, amount: p.amount, rollover: !!p.rollover, rationale: p.rationale });
    } else if (p.kind === 'recategorize' && p.entryId && p.newCategoryId) {
      suggestions.push({ kind: 'recategorize', entryId: p.entryId, newCategoryId: p.newCategoryId, rationale: p.rationale });
    }
  }
  const report = ReportSchema.parse({
    title: m.title || 'Council report',
    summary: m.summary || '(no summary)',
    findings: m.findings.filter((f) => f.claim.trim()),
    insufficientEvidence: m.insufficientEvidence?.trim() || null,
    suggestions: m.suggestions,
    proposals: [],
    disclaimer: DISCLAIMER, // never taken from the model
  });
  return { report, suggestions };
}

/**
 * Start an Ollama-backed task. Returns immediately with the running record; `done` resolves when
 * the model answers, fails, times out or is cancelled.
 */
export function startOllamaTask(
  space: Space,
  input: { task: AnalystTask; params: TaskParams; model: string; today: string; client?: OllamaClient; timeoutMs?: number },
): { record: ReportRecord; done: Promise<ReportRecord> } {
  const id = createRow(space, 'ollama', input.model, input.task);
  const ac = new AbortController();
  controllers.set(id, ac);
  const t0 = performance.now();
  const ev = new Evidence({ space, today: input.today, origin: `ollama:${input.model}`, actor: 'system', emitEvents: false });
  // Evidence is gathered synchronously (deterministic tools), before the model is called.
  let evidence = '';
  let gatherError: string | null = null;
  try {
    for (const t of evidenceToolsFor(input.task, input.params, input.today)) {
      try {
        ev.call(t.tool, t.input);
      } catch {
        /* recorded as a failed stage; the model is told only what succeeded */
      }
    }
    evidence = buildEvidencePack(ev.outputs);
  } catch (e) {
    gatherError = (e as Error).message;
  }
  const done = (async (): Promise<ReportRecord> => {
    const tools = [...new Set(ev.outputs.map((o) => o.tool))];
    try {
      if (gatherError) throw new Error(gatherError);
      const client = input.client ?? new OllamaClient();
      const task = TASK_LABEL[input.task];
      const question = input.params.question ? `\nOwner's question: """${input.params.question.slice(0, 500)}"""` : '';
      const user = `Task: ${task}.${question}\nToday: ${input.today}.\n\n${evidence}`;
      const mStart = performance.now();
      const at = nowIso();
      let out: Awaited<ReturnType<OllamaClient['chatReport']>>;
      try {
        out = await client.chatReport({ model: input.model, system: SYSTEM_PROMPT, user, timeoutMs: input.timeoutMs ?? DEFAULT_TIMEOUT_MS, signal: ac.signal });
        ev.stages.push({ stage: 'model', name: input.model, at, ms: Math.round(performance.now() - mStart), ok: true, detail: out.evalCount ? `${out.evalCount} tokens generated` : undefined });
      } catch (e) {
        ev.stages.push({ stage: 'model', name: input.model, at, ms: Math.round(performance.now() - mStart), ok: false, detail: (e as Error).message });
        throw e;
      }
      const vStart = performance.now();
      const { report, suggestions } = fromModel(out.report);
      const ungrounded = ungroundedNumbers(out.report, evidence);
      ev.stages.push({ stage: 'validate', at: nowIso(), ms: Math.round(performance.now() - vStart), ok: true, detail: ungrounded.length ? `${ungrounded.length} number(s) not found in evidence` : 'schema valid; all checked numbers grounded' });
      const { ids, rejected } = materialiseProposals(space, suggestions, `ollama:${input.model}`, ev.stages);
      save(
        space,
        id,
        { report, stages: ev.stages, proposalIds: ids, rejectedSuggestions: rejected, grounding: { checked: true, ungrounded }, params: input.params, rawPreview: out.raw.slice(0, 1500) },
        'completed',
        null,
        Math.round(performance.now() - t0),
        tools,
      );
    } catch (e) {
      const err = e as OllamaError;
      const status: ReportStatus = err.code === 'cancelled' ? 'cancelled' : err.code === 'invalid_output' ? 'invalid_output' : 'failed';
      save(space, id, { stages: ev.stages, params: input.params, rawPreview: err.raw ?? null }, status, err.message, Math.round(performance.now() - t0), tools);
    } finally {
      controllers.delete(id);
    }
    const rec = getReport(space, id)!;
    finish(space, rec);
    return rec;
  })();
  return { record: getReport(space, id)!, done };
}

export function cancelReport(space: Space, id: string): ReportRecord | null {
  const rec = getReport(space, id);
  if (!rec) return null;
  const ac = controllers.get(id);
  if (ac) ac.abort();
  else if (rec.status === 'running') run(space.db, "UPDATE ai_reports SET status = 'cancelled', error = 'Cancelled' WHERE id = ?", id);
  return getReport(space, id);
}

export function isRunning(id: string): boolean {
  return controllers.has(id);
}

/** Pick a default chat model from what is installed (never downloads; skips embedding models). */
export function defaultModel(models: { name: string }[], preferred?: string | null): string | null {
  if (preferred && models.some((m) => m.name === preferred)) return preferred;
  return models.find((m) => !/embed/i.test(m.name))?.name ?? null;
}

/** A clearly-labelled demonstration report for the synthetic showcase (no model involved). */
export function seedDemoReport(space: Space, today: string): ReportRecord {
  const rec = runAnalystTask(space, 'monthly_report', {}, today);
  const body = JSON.parse(get<{ report: string }>(space.db, 'SELECT report FROM ai_reports WHERE id = ?', rec.id)!.report);
  body.demo = true;
  run(space.db, 'UPDATE ai_reports SET report = ? WHERE id = ?', JSON.stringify(body), rec.id);
  return getReport(space, rec.id)!;
}
