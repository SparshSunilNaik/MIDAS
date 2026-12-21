/** Scenario, portfolio, import/export, backup and AI routes. */
import type { Hono } from 'hono';
import { z } from 'zod';
import { addMonthsToMonth, monthOf } from '../core/dates.ts';
import { ScenarioSpecSchema } from '../core/forecast.ts';
import { ASSET_CLASSES } from '../core/portfolio.ts';
import { archiveHolding, createHolding, listHoldings, portfolioSummary, recordPrice, recordTrade, valuationHistory } from '../db/portfolio.ts';
import { buildBaseline, compareScenariosFor, createScenario, deleteScenario, getScenario, listScenarios, runScenario, scenarioCsv, updateScenario } from '../db/scenarios.ts';
import { type AppEnv, amountFor, body, HttpError, query, zAmount, zDate, zId, zText } from './http.ts';
import { registerAiRoutes } from './routes-ai.ts';
import { registerDataRoutes } from './routes-data.ts';
import type { SystemStore } from './system.ts';

export function registerExtraRoutes(app: Hono<AppEnv>, ctx: { today: () => string; system: SystemStore }) {
  const { today } = ctx;

  // ---------------------------------------------------------------- scenarios & forecasts
  app.get('/api/forecast/baseline', (c) => {
    const q = query(c, z.object({ lookback: z.coerce.number().int().min(1).max(36).default(6), months: z.coerce.number().int().min(1).max(120).default(12) }));
    return c.json(buildBaseline(c.get('space'), { today: today(), lookbackMonths: q.lookback, months: q.months }));
  });

  app.get('/api/scenarios', (c) => c.json({ scenarios: listScenarios(c.get('space')) }));

  app.post('/api/scenarios', async (c) => {
    const spec = await body(c, ScenarioSpecSchema);
    return c.json({ scenario: createScenario(c.get('space'), spec) }, 201);
  });

  app.put('/api/scenarios/:id', async (c) => {
    const spec = await body(c, ScenarioSpecSchema);
    return c.json({ scenario: updateScenario(c.get('space'), c.req.param('id'), spec) });
  });

  app.delete('/api/scenarios/:id', (c) => c.json(deleteScenario(c.get('space'), c.req.param('id'))));

  app.post('/api/scenarios/run', async (c) => {
    const b = await body(c, z.object({ spec: ScenarioSpecSchema, lookback: z.number().int().min(1).max(36).default(6) }));
    return c.json(runScenario(c.get('space'), b.spec, { today: today(), lookbackMonths: b.lookback }));
  });

  app.post('/api/scenarios/compare', async (c) => {
    const b = await body(c, z.object({ specs: z.array(ScenarioSpecSchema).min(1).max(8), lookback: z.number().int().min(1).max(36).default(6) }));
    return c.json(compareScenariosFor(c.get('space'), b.specs, { today: today(), lookbackMonths: b.lookback }));
  });

  app.get('/api/scenarios/:id/export.csv', (c) => {
    const s = getScenario(c.get('space'), c.req.param('id'));
    if (!s) throw new HttpError(404, 'not_found', 'Scenario not found');
    const { result } = runScenario(c.get('space'), s.spec, { today: today(), emit: false });
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="midas-scenario-${s.id}.csv"`);
    return c.body(scenarioCsv(result));
  });

  // ---------------------------------------------------------------- portfolio (off-ledger tracker)
  app.get('/api/portfolio', (c) => {
    const space = c.get('space');
    const t = today();
    const month = monthOf(t);
    return c.json({
      summary: portfolioSummary(space, t),
      holdings: listHoldings(space, { asOf: t, includeArchived: c.req.query('archived') === '1' }),
      history: valuationHistory(space, addMonthsToMonth(month, -11), month),
      assetClasses: ASSET_CLASSES,
    });
  });

  app.post('/api/portfolio/holdings', async (c) => {
    const b = await body(c, z.object({ name: zText(80).min(1), symbol: zText(20).optional().nullable(), assetClass: z.enum(ASSET_CLASSES), currency: z.string().max(3).optional() }));
    return c.json({ holding: createHolding(c.get('space'), b) }, 201);
  });

  app.patch('/api/portfolio/holdings/:id', async (c) => {
    const b = await body(c, z.object({ archived: z.boolean() }));
    return c.json(archiveHolding(c.get('space'), c.req.param('id'), b.archived) ?? { ok: true });
  });

  app.post('/api/portfolio/holdings/:id/trades', async (c) => {
    const space = c.get('space');
    const b = await body(c, z.object({ date: zDate, side: z.enum(['buy', 'sell']), quantity: z.string().max(40), unitPrice: z.string().max(40), fees: zAmount.optional().nullable() }));
    const h = listHoldings(space, { includeArchived: true }).find((x) => x.id === c.req.param('id'));
    if (!h) throw new HttpError(404, 'not_found', 'Holding not found');
    return c.json({ holding: recordTrade(space, h.id, { ...b, fees: b.fees ? amountFor(b.fees, h.currency) : 0 }) }, 201);
  });

  app.post('/api/portfolio/holdings/:id/prices', async (c) => {
    const b = await body(c, z.object({ date: zDate, unitPrice: z.string().max(40) }));
    const id = zId.parse(c.req.param('id'));
    return c.json({ holding: recordPrice(c.get('space'), id, b) }, 201);
  });

  registerDataRoutes(app, ctx);
  registerAiRoutes(app, ctx);
}
