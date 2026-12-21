/** Ledger, accounts, events, reports, budgets, goals, recurring and reconciliation routes. */
import type { Hono } from 'hono';
import { z } from 'zod';
import { addMonthsToMonth, monthEnd, monthOf, monthStart } from '../core/dates.ts';
import { ACCOUNT_TYPES, ENTRY_KINDS, ENTRY_SOURCES, LedgerError, type Operation } from '../core/ledger.ts';
import { isSupportedCurrency } from '../core/money.ts';
import { categoryTotals, monthlyFlows, netWorthSeries, snapshot, trailingAverages, unusualTransactions } from '../db/analytics.ts';
import {
  budgetStatus,
  createGoal,
  createRecurring,
  deleteBudget,
  dueOccurrences,
  listGoals,
  listRecurring,
  moveGoal,
  setBudget,
  settleOccurrence,
  updateGoal,
  updateRecurring,
} from '../db/planning.ts';
import type { Space } from '../db/space.ts';
import { createTemplate, deleteTemplate, listTemplates, touchTemplate } from '../db/templates.ts';
import { GOAL_THEMES } from '../db/planning.ts';
import { type AppEnv, amountFor, body, HttpError, idempotencyKey, query, zAmount, zDate, zId, zMonth, zText } from './http.ts';

function currencyOf(space: Space, accountId: string): string {
  const a = space.account(accountId);
  if (!a) throw new LedgerError('unknown_account', 'Unknown account');
  return a.currency;
}

const opBase = {
  date: zDate,
  description: zText(200).min(1, 'Description is required'),
  amount: zAmount,
  payee: zText(120).optional().nullable(),
  memo: zText(500).optional().nullable(),
};

export const OperationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('income'), accountId: zId, categoryId: zId, ...opBase }),
  z.object({ type: z.literal('expense'), accountId: zId, categoryId: zId, ...opBase }),
  z.object({ type: z.literal('refund'), accountId: zId, categoryId: zId, ...opBase }),
  z.object({ type: z.literal('transfer'), fromAccountId: zId, toAccountId: zId, ...opBase }),
  z.object({ type: z.literal('borrow'), liabilityId: zId, accountId: zId, ...opBase }),
  z.object({
    type: z.literal('repayment'),
    liabilityId: zId,
    accountId: zId,
    interest: zAmount.optional().nullable(),
    interestCategoryId: zId.optional().nullable(),
    ...opBase,
  }),
  z.object({ type: z.literal('opening'), accountId: zId, ...opBase }),
]);

/** Convert the API's decimal-string operation into an exact minor-unit domain operation. */
export function toOperation(space: Space, o: z.infer<typeof OperationSchema>): Operation {
  const base = { date: o.date, description: o.description, payee: o.payee ?? null, memo: o.memo ?? null };
  switch (o.type) {
    case 'income':
    case 'expense':
    case 'refund':
      return { ...base, type: o.type, accountId: o.accountId, categoryId: o.categoryId, amount: amountFor(o.amount, currencyOf(space, o.accountId)) };
    case 'transfer':
      return { ...base, type: 'transfer', fromAccountId: o.fromAccountId, toAccountId: o.toAccountId, amount: amountFor(o.amount, currencyOf(space, o.fromAccountId)) };
    case 'borrow':
      return { ...base, type: 'borrow', liabilityId: o.liabilityId, accountId: o.accountId, amount: amountFor(o.amount, currencyOf(space, o.liabilityId)) };
    case 'repayment': {
      const cur = currencyOf(space, o.liabilityId);
      return {
        ...base,
        type: 'repayment',
        liabilityId: o.liabilityId,
        accountId: o.accountId,
        amount: amountFor(o.amount, cur),
        interest: o.interest ? amountFor(o.interest, cur) : 0,
        interestCategoryId: o.interestCategoryId ?? null,
      };
    }
    case 'opening': {
      const cur = currencyOf(space, o.accountId);
      return { ...base, type: 'opening', accountId: o.accountId, equityId: space.openingEquity(cur).id, amount: amountFor(o.amount, cur) };
    }
  }
}

export function registerFinanceRoutes(app: Hono<AppEnv>, ctx: { today: () => string }) {
  const { today } = ctx;

  // ---------------------------------------------------------------- overview
  app.get('/api/overview', (c) => {
    const space = c.get('space');
    const t = today();
    const month = monthOf(t);
    return c.json({
      space: c.get('spaceInfo'),
      cityName: space.getMeta('city_name') ?? c.get('spaceInfo').name,
      showcase: space.getMeta('showcase') === '1',
      today: t,
      snapshot: snapshot(space, t),
      flows: monthlyFlows(space, addMonthsToMonth(month, -11), month),
      budgets: budgetStatus(space, month),
      goals: listGoals(space, false, t),
      due: dueOccurrences(space, undefined, 10), // each schedule uses its own time zone for "today"
      recentEvents: space.recentEvents(20),
      latestSeq: space.latestEventSeq(),
      integrity: space.verifyIntegrity(),
      topCategories: categoryTotals(space, monthStart(month), t, 'expense').slice(0, 6),
    });
  });

  // ---------------------------------------------------------------- accounts
  app.get('/api/accounts', (c) => {
    const space = c.get('space');
    const bal = space.balances();
    return c.json({ accounts: space.accounts().map((a) => ({ ...a, balance: bal.get(a.id) ?? 0 })) });
  });

  app.post('/api/accounts', async (c) => {
    const space = c.get('space');
    const b = await body(
      c,
      z.object({
        name: zText(80).min(1),
        type: z.enum(ACCOUNT_TYPES),
        subtype: z.string().max(32).optional(),
        currency: z.string().refine(isSupportedCurrency, 'Unsupported currency').optional(),
        openingBalance: zAmount.optional().nullable(),
        openingDate: zDate.optional(),
      }),
    );
    const key = idempotencyKey(c);
    const result = space.idempotent('account.create', key, b, () => {
      const acct = space.createAccount({ name: b.name, type: b.type, subtype: b.subtype, currency: b.currency });
      let entryId: string | null = null;
      if (b.openingBalance && (b.type === 'asset' || b.type === 'liability')) {
        const amount = amountFor(b.openingBalance, acct.currency);
        if (amount !== 0) {
          const r = space.postOperation({
            type: 'opening',
            date: b.openingDate ?? today(),
            description: `Opening balance — ${acct.name}`,
            amount,
            accountId: acct.id,
            equityId: space.openingEquity(acct.currency).id,
          });
          entryId = r.entry.id;
        }
      }
      return { accountId: acct.id, entryId };
    });
    return c.json({ account: space.account(result.result.accountId), openingEntryId: result.result.entryId, replayed: result.replayed }, 201);
  });

  app.patch('/api/accounts/:id', async (c) => {
    const b = await body(c, z.object({ name: zText(80).min(1).optional(), archived: z.boolean().optional() }));
    return c.json({ account: c.get('space').updateAccount(c.req.param('id'), b) });
  });

  // ---------------------------------------------------------------- operations & entries
  app.post('/api/operations', async (c) => {
    const space = c.get('space');
    const o = await body(c, OperationSchema);
    const op = toOperation(space, o);
    const r = space.postOperation(op, { source: 'manual', actor: 'user', idempotencyKey: idempotencyKey(c) });
    return c.json({ entry: r.entry, event: r.event, replayed: r.replayed }, r.replayed ? 200 : 201);
  });

  app.post('/api/entries', async (c) => {
    const space = c.get('space');
    const b = await body(
      c,
      z.object({
        date: zDate,
        description: zText(200).min(1),
        memo: zText(500).optional().nullable(),
        payee: zText(120).optional().nullable(),
        currency: z.string().refine(isSupportedCurrency, 'Unsupported currency'),
        lines: z.array(z.object({ accountId: zId, debit: zAmount.optional().nullable(), credit: zAmount.optional().nullable(), memo: zText(200).optional().nullable() })).min(2).max(100),
      }),
    );
    const lines = b.lines.map((l, i) => {
      const d = l.debit ? amountFor(l.debit, b.currency) : 0;
      const cr = l.credit ? amountFor(l.credit, b.currency) : 0;
      if ((d !== 0) === (cr !== 0) || d < 0 || cr < 0) throw new LedgerError('invalid_line', `Line ${i + 1} needs exactly one positive debit or credit`);
      return { accountId: l.accountId, amount: d - cr, memo: l.memo ?? null };
    });
    const r = space.post(
      { date: b.date, description: b.description, memo: b.memo ?? null, payee: b.payee ?? null, kind: 'general', currency: b.currency, lines },
      { source: 'manual', actor: 'user', idempotencyKey: idempotencyKey(c) },
    );
    return c.json({ entry: r.entry, event: r.event, replayed: r.replayed }, r.replayed ? 200 : 201);
  });

  app.get('/api/entries', (c) => {
    const q = query(
      c,
      z.object({
        from: zDate.optional(),
        to: zDate.optional(),
        kind: z.enum(ENTRY_KINDS).optional(),
        source: z.enum(ENTRY_SOURCES).optional(),
        accountId: zId.optional(),
        batchId: zId.optional(),
        search: z.string().max(100).optional(),
        reconciliation: z.enum(['uncleared', 'cleared', 'reconciled']).optional(),
        limit: z.coerce.number().int().min(1).max(500).optional(),
        offset: z.coerce.number().int().min(0).optional(),
        order: z.enum(['asc', 'desc']).optional(),
      }),
    );
    return c.json(c.get('space').listEntries(q));
  });

  app.get('/api/entries/:id', (c) => {
    const space = c.get('space');
    const e = space.entry(c.req.param('id'));
    if (!e) throw new HttpError(404, 'not_found', 'Entry not found');
    const events = space.db
      .prepare('SELECT seq, id, at, type FROM domain_events WHERE entry_id = ? ORDER BY seq')
      .all(e.id) as { seq: number; id: string; at: string; type: string }[];
    return c.json({ entry: e, audit: space.auditLog({ entityId: e.id }), events });
  });

  app.post('/api/entries/:id/reverse', async (c) => {
    const space = c.get('space');
    const b = await body(c, z.object({ date: zDate.optional(), reason: zText(300).optional() }));
    const r = space.reverse(c.req.param('id'), { date: b.date ?? today(), reason: b.reason, idempotencyKey: idempotencyKey(c) });
    return c.json({ entry: r.entry, event: r.event, replayed: r.replayed }, r.replayed ? 200 : 201);
  });

  // ---------------------------------------------------------------- events & audit
  app.get('/api/events', (c) => {
    const q = query(c, z.object({ after: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(100) }));
    const space = c.get('space');
    return c.json({ events: space.events(q.after, q.limit), latestSeq: space.latestEventSeq() });
  });

  app.get('/api/events/recent', (c) => {
    const q = query(c, z.object({ limit: z.coerce.number().int().min(1).max(200).default(30) }));
    return c.json({ events: c.get('space').recentEvents(q.limit) });
  });

  app.get('/api/audit', (c) => {
    const q = query(c, z.object({ limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0), entityId: z.string().max(80).optional() }));
    return c.json({ audit: c.get('space').auditLog(q) });
  });

  app.get('/api/integrity', (c) => c.json(c.get('space').verifyIntegrity()));

  // ---------------------------------------------------------------- reports
  app.get('/api/reports/cashflow', (c) => {
    const month = monthOf(today());
    const q = query(c, z.object({ from: zMonth.default(addMonthsToMonth(month, -11)), to: zMonth.default(month) }));
    return c.json({ flows: monthlyFlows(c.get('space'), q.from, q.to) });
  });

  app.get('/api/reports/categories', (c) => {
    const t = today();
    const q = query(c, z.object({ from: zDate.default(monthStart(monthOf(t))), to: zDate.default(t), type: z.enum(['income', 'expense']).default('expense') }));
    return c.json({ categories: categoryTotals(c.get('space'), q.from, q.to, q.type) });
  });

  app.get('/api/reports/networth', (c) => {
    const month = monthOf(today());
    const q = query(c, z.object({ from: zMonth.default(addMonthsToMonth(month, -11)), to: zMonth.default(month) }));
    return c.json({ series: netWorthSeries(c.get('space'), q.from, q.to) });
  });

  app.get('/api/reports/unusual', (c) => {
    const t = today();
    const q = query(c, z.object({ from: zDate.default(monthStart(addMonthsToMonth(monthOf(t), -5))), to: zDate.default(t) }));
    return c.json({ unusual: unusualTransactions(c.get('space'), q.from, q.to) });
  });

  app.get('/api/reports/averages', (c) => {
    const q = query(c, z.object({ months: z.coerce.number().int().min(1).max(36).default(6) }));
    return c.json(trailingAverages(c.get('space'), monthOf(today()), q.months));
  });

  // ---------------------------------------------------------------- budgets
  app.get('/api/budgets', (c) => {
    const q = query(c, z.object({ month: zMonth.default(monthOf(today())) }));
    const space = c.get('space');
    const prev = addMonthsToMonth(q.month, -1);
    return c.json({
      month: q.month,
      budgets: budgetStatus(space, q.month),
      categories: categoryTotals(space, monthStart(q.month), monthEnd(q.month), 'expense'),
      previous: budgetStatus(space, prev),
    });
  });

  app.put('/api/budgets', async (c) => {
    const space = c.get('space');
    const b = await body(c, z.object({ categoryId: zId, month: zMonth, amount: zAmount, rollover: z.boolean().default(false) }));
    const st = setBudget(space, { categoryId: b.categoryId, month: b.month, amount: amountFor(b.amount, currencyOf(space, b.categoryId)), rollover: b.rollover });
    return c.json({ budget: st });
  });

  app.delete('/api/budgets/:categoryId', (c) => c.json(deleteBudget(c.get('space'), c.req.param('categoryId'))));

  // ---------------------------------------------------------------- goals
  app.get('/api/goals', (c) => c.json({ goals: listGoals(c.get('space'), c.req.query('archived') === '1', today()) }));

  app.post('/api/goals', async (c) => {
    const space = c.get('space');
    const b = await body(c, z.object({ name: zText(80).min(1), target: zAmount, deadline: zDate.optional().nullable(), accountId: zId.optional().nullable(), theme: z.enum(GOAL_THEMES).optional() }));
    const currency = b.accountId ? currencyOf(space, b.accountId) : space.baseCurrency;
    const g = createGoal(space, { name: b.name, target: amountFor(b.target, currency), deadline: b.deadline ?? null, accountId: b.accountId ?? null, theme: b.theme });
    return c.json({ goal: g }, 201);
  });

  app.patch('/api/goals/:id', async (c) => {
    const space = c.get('space');
    const b = await body(c, z.object({ name: zText(80).min(1).optional(), target: zAmount.optional(), deadline: zDate.optional().nullable(), archived: z.boolean().optional(), theme: z.enum(GOAL_THEMES).optional() }));
    const g = listGoals(space, true).find((x) => x.id === c.req.param('id'));
    if (!g) throw new HttpError(404, 'not_found', 'Goal not found');
    return c.json({ goal: updateGoal(space, g.id, { ...b, target: b.target ? amountFor(b.target, g.currency) : undefined }) });
  });

  app.post('/api/goals/:id/move', async (c) => {
    const space = c.get('space');
    const b = await body(c, z.object({ direction: z.enum(['contribute', 'withdraw']), amount: zAmount, date: zDate.optional(), note: zText(200).optional().nullable() }));
    const g = listGoals(space, true).find((x) => x.id === c.req.param('id'));
    if (!g) throw new HttpError(404, 'not_found', 'Goal not found');
    const amt = amountFor(b.amount, g.currency);
    if (amt <= 0) throw new LedgerError('invalid_amount', 'Amount must be greater than zero');
    const r = moveGoal(space, g.id, { amount: b.direction === 'contribute' ? amt : -amt, date: b.date ?? today(), note: b.note ?? null, idempotencyKey: idempotencyKey(c) });
    return c.json(r, r.replayed ? 200 : 201);
  });

  // ---------------------------------------------------------------- recurring
  app.get('/api/recurring', (c) => {
    const space = c.get('space');
    const q = query(c, z.object({ horizon: z.coerce.number().int().min(0).max(366).default(30) }));
    return c.json({ items: listRecurring(space), upcoming: dueOccurrences(space, undefined, q.horizon), today: today() });
  });

  app.post('/api/recurring', async (c) => {
    const space = c.get('space');
    const b = await body(
      c,
      z.object({
        name: zText(120).min(1),
        opType: z.enum(['income', 'expense', 'transfer']),
        amount: zAmount,
        accountId: zId,
        counterId: zId,
        frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
        interval: z.number().int().min(1).max(366).default(1),
        anchorDate: zDate,
        endDate: zDate.optional().nullable(),
        timezone: z.string().max(64).optional(),
        autoPost: z.boolean().default(false),
      }),
    );
    const item = createRecurring(space, { ...b, amount: amountFor(b.amount, currencyOf(space, b.accountId)), endDate: b.endDate ?? null });
    return c.json({ item }, 201);
  });

  app.patch('/api/recurring/:id', async (c) => {
    const space = c.get('space');
    const b = await body(c, z.object({ active: z.boolean().optional(), autoPost: z.boolean().optional(), amount: zAmount.optional(), name: zText(120).min(1).optional() }));
    const item = listRecurring(space).find((r) => r.id === c.req.param('id'));
    if (!item) throw new HttpError(404, 'not_found', 'Recurring item not found');
    return c.json({ item: updateRecurring(space, item.id, { ...b, amount: b.amount ? amountFor(b.amount, item.currency) : undefined }) });
  });

  app.post('/api/recurring/:id/settle', async (c) => {
    const space = c.get('space');
    const b = await body(c, z.object({ dueDate: zDate, action: z.enum(['post', 'skip']) }));
    if (b.dueDate > today()) throw new HttpError(400, 'not_due', 'This occurrence is not due yet');
    const r = settleOccurrence(space, c.req.param('id'), b.dueDate, b.action);
    return c.json({ status: r.status, entryId: r.entryId, replayed: r.replayed, event: r.result?.event ?? null });
  });

  // ---------------------------------------------------------------- templates (pre-fill only; never auto-post)
  app.get('/api/templates', (c) => c.json({ templates: listTemplates(c.get('space')) }));

  app.post('/api/templates', async (c) => {
    const b = await body(c, z.object({ name: zText(80).min(1), operation: z.record(z.string(), z.union([z.string().max(200), z.number(), z.null()])) }));
    const allowed = ['type', 'accountId', 'categoryId', 'fromAccountId', 'toAccountId', 'liabilityId', 'interestCategoryId', 'amount', 'description', 'payee'];
    const op = Object.fromEntries(Object.entries(b.operation).filter(([k]) => allowed.includes(k)));
    if (!['income', 'expense', 'refund', 'transfer', 'borrow', 'repayment'].includes(String(op.type))) throw new HttpError(400, 'invalid_template', 'Unsupported template type');
    return c.json({ template: createTemplate(c.get('space'), b.name, op) }, 201);
  });

  app.post('/api/templates/:id/use', (c) => {
    touchTemplate(c.get('space'), zId.parse(c.req.param('id')));
    return c.json({ ok: true });
  });

  app.delete('/api/templates/:id', (c) => c.json(deleteTemplate(c.get('space'), zId.parse(c.req.param('id')))));

  // ---------------------------------------------------------------- per-space city preferences
  const CityPrefs = z.object({
    lighting: z.enum(['night', 'day', 'auto', 'cycle']).optional(),
    weather: z.enum(['clear', 'rain', 'auto']).optional(),
    ambient: z.boolean().optional(),
    citizens: z.boolean().optional(),
  });
  const readPrefs = (space: Space) => {
    try {
      return CityPrefs.parse(JSON.parse(space.getMeta('city_prefs') ?? '{}'));
    } catch {
      return {};
    }
  };
  app.get('/api/city', (c) => {
    const space = c.get('space');
    return c.json({ cityName: space.getMeta('city_name') ?? c.get('spaceInfo').name, prefs: { lighting: 'night', weather: 'clear', ambient: true, citizens: true, ...readPrefs(space) } });
  });
  app.put('/api/city', async (c) => {
    const space = c.get('space');
    const b = await body(c, z.object({ cityName: zText(60).min(1).optional(), prefs: CityPrefs.optional() }));
    if (b.cityName) {
      space.setMeta('city_name', b.cityName);
      if (c.get('spaceInfo').kind !== 'showcase') c.get('system').renameSpace(c.get('spaceInfo').id, b.cityName);
    }
    if (b.prefs) space.setMeta('city_prefs', JSON.stringify({ ...readPrefs(space), ...b.prefs }));
    space.audit('user', 'city.preferences', 'space', c.get('spaceInfo').id, b);
    return c.json({ cityName: space.getMeta('city_name'), prefs: { lighting: 'night', weather: 'clear', ambient: true, citizens: true, ...readPrefs(space) } });
  });

  // ---------------------------------------------------------------- reconciliation
  app.get('/api/reconcile/:accountId', (c) => {
    const space = c.get('space');
    const id = c.req.param('accountId');
    const q = query(c, z.object({ status: z.enum(['uncleared', 'cleared', 'reconciled']).optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }));
    return c.json({
      summary: space.reconciliationSummary(id),
      entries: space.listEntries({ accountId: id, reconciliation: q.status, limit: q.limit }).entries,
    });
  });

  app.post('/api/reconcile', async (c) => {
    const b = await body(c, z.object({ lineIds: z.array(zId).min(1).max(1000), status: z.enum(['uncleared', 'cleared', 'reconciled']), statementDate: zDate.optional().nullable() }));
    return c.json(c.get('space').setReconciliation(b.lineIds, b.status, b.statementDate ?? null));
  });
}
