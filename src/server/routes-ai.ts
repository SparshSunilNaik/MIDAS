/** AI Council routes: controller status, tools catalogue, settings, tasks, reports and proposals. */
import type { Hono } from 'hono';
import { z } from 'zod';
import { cancelReport, defaultModel, getReport, listReports, runAnalystTask, startOllamaTask } from '../ai/council.ts';
import { OllamaClient } from '../ai/ollama.ts';
import { decideProposal, getProposal, listProposals } from '../ai/proposals.ts';
import { controllerStatuses } from '../ai/providers.ts';
import { ANALYST_TASKS, TaskParamsSchema } from '../ai/report.ts';
import { toolCatalog } from '../ai/tools.ts';
import { type AppEnv, body, HttpError, query, rateLimit, zId } from './http.ts';
import { mcpAccessAllowed, type SystemStore } from './system.ts';

export function registerAiRoutes(app: Hono<AppEnv>, ctx: { today: () => string; system: SystemStore }) {
  const { today, system } = ctx;
  const settings = () => ({
    ollamaEnabled: system.setting('ai.ollama.enabled') === '1',
    ollamaModel: system.setting('ai.ollama.model'),
  });

  app.get('/api/ai/providers', async (c) => {
    const s = settings();
    return c.json({ controllers: await controllerStatuses(s), settings: s });
  });

  app.get('/api/ai/tools', (c) => c.json({ tools: toolCatalog() }));

  // Per-space MCP authorization. The showcase is always available (fictional data);
  // every other space must be enabled explicitly by the owner.
  app.get('/api/ai/mcp-access', (c) =>
    c.json({ spaces: system.spaces().map((s) => ({ id: s.id, name: s.name, kind: s.kind, allowed: mcpAccessAllowed(system, s.id), locked: s.kind === 'showcase' })) }),
  );

  app.put('/api/ai/mcp-access', async (c) => {
    const b = await body(c, z.object({ spaceId: zId, allowed: z.boolean() }));
    const info = system.spaceInfo(b.spaceId);
    if (!info) throw new HttpError(404, 'not_found', 'Space not found');
    if (info.kind === 'showcase') throw new HttpError(400, 'showcase', 'The fictional showcase is always available to MCP clients');
    system.setSetting(`mcp.allow.${b.spaceId}`, b.allowed ? '1' : '0');
    c.get('space').audit('user', b.allowed ? 'mcp.access.enabled' : 'mcp.access.disabled', 'space', b.spaceId, {});
    return c.json({ id: info.id, allowed: b.allowed });
  });

  app.get('/api/ai/settings', (c) => c.json(settings()));

  app.put('/api/ai/settings', async (c) => {
    const b = await body(c, z.object({ ollamaEnabled: z.boolean().optional(), ollamaModel: z.string().trim().max(120).nullable().optional() }));
    if (b.ollamaEnabled !== undefined) system.setSetting('ai.ollama.enabled', b.ollamaEnabled ? '1' : '0');
    if (b.ollamaModel !== undefined) system.setSetting('ai.ollama.model', b.ollamaModel ?? '');
    c.get('space').audit('user', 'ai.settings.updated', 'settings', null, b);
    return c.json(settings());
  });

  app.post('/api/ai/run', async (c) => {
    rateLimit(`ai:${c.get('session').id}`, 30, 60_000);
    const b = await body(
      c,
      z.object({
        provider: z.enum(['analyst', 'ollama']),
        task: z.enum(ANALYST_TASKS),
        params: TaskParamsSchema,
        model: z.string().trim().max(120).optional(),
      }),
    );
    const space = c.get('space');
    if (b.provider === 'analyst') {
      return c.json({ report: runAnalystTask(space, b.task, b.params, today()) }, 201);
    }
    const s = settings();
    if (!s.ollamaEnabled) {
      throw new HttpError(403, 'ollama_disabled', 'Local model analysis is off. Enable Ollama in the Council settings first — MIDAS never calls a model without your consent.');
    }
    const client = new OllamaClient();
    let models: { name: string }[];
    try {
      models = await client.listModels();
    } catch {
      throw new HttpError(503, 'ollama_unreachable', `Ollama is not reachable at ${client.base}. Start it with "ollama serve".`);
    }
    const model = b.model ?? defaultModel(models, s.ollamaModel);
    if (!model || !models.some((m) => m.name === model)) {
      throw new HttpError(400, 'model_missing', 'That model is not installed in Ollama. MIDAS never downloads models — install one yourself with "ollama pull".');
    }
    const { record, done } = startOllamaTask(space, { task: b.task, params: b.params, model, today: today(), client });
    done.catch(() => undefined);
    return c.json({ report: record }, 202);
  });

  app.get('/api/ai/reports', (c) => {
    const q = query(c, z.object({ limit: z.coerce.number().int().min(1).max(200).default(30) }));
    return c.json({ reports: listReports(c.get('space'), q.limit) });
  });

  app.get('/api/ai/reports/:id', (c) => {
    const r = getReport(c.get('space'), zId.parse(c.req.param('id')));
    if (!r) throw new HttpError(404, 'not_found', 'Report not found');
    return c.json({ report: r });
  });

  app.post('/api/ai/reports/:id/cancel', (c) => {
    const r = cancelReport(c.get('space'), zId.parse(c.req.param('id')));
    if (!r) throw new HttpError(404, 'not_found', 'Report not found');
    return c.json({ report: r });
  });

  app.get('/api/ai/proposals', (c) => {
    const q = query(c, z.object({ status: z.enum(['pending', 'approved', 'rejected', 'failed']).optional() }));
    return c.json({ proposals: listProposals(c.get('space'), { status: q.status }) });
  });

  app.post('/api/ai/proposals/:id/decide', async (c) => {
    const b = await body(c, z.object({ decision: z.enum(['approve', 'reject']) }));
    const space = c.get('space');
    const id = zId.parse(c.req.param('id'));
    if (!getProposal(space, id)) throw new HttpError(404, 'not_found', 'Proposal not found');
    const p = decideProposal(space, id, b.decision, 'user');
    const entryId = (p.result?.entryId as string | undefined) ?? (p.result?.correctedEntryId as string | undefined) ?? null;
    return c.json({ proposal: p, entry: entryId ? space.entry(entryId) : null });
  });
}
