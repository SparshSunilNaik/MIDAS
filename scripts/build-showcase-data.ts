/**
 * Generate the static showcase dataset from the REAL synthetic seed (src/db/showcase.ts).
 * Everything is fictional. Writes web/showcase/src/data.generated.json.
 *   node scripts/build-showcase-data.ts [YYYY-MM-DD]
 * The date defaults to today, so the showcase always looks current when rebuilt.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { seedDemoReport } from '../src/ai/council.ts';
import { addMonthsToMonth, monthOf, monthStart, todayIn } from '../src/core/dates.ts';
import { categoryTotals, monthlyFlows, snapshot } from '../src/db/analytics.ts';
import { openSpace } from '../src/db/index.ts';
import { budgetStatus, dueOccurrences, listGoals } from '../src/db/planning.ts';
import { portfolioSummary } from '../src/db/portfolio.ts';
import { buildBaseline } from '../src/db/scenarios.ts';
import { seedShowcase, SHOWCASE_CITY, SHOWCASE_PERSONA } from '../src/db/showcase.ts';

const today = process.argv[2] ?? todayIn();
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error(`Invalid date ${today}`);
const dir = mkdtempSync(join(tmpdir(), 'midas-showcase-data-'));
const out = resolve('web/showcase/src/data.generated.json');

try {
  const space = openSpace(join(dir, 'showcase.db'), 'INR');
  seedShowcase(space, today);
  const report = seedDemoReport(space, today);
  const month = monthOf(today);
  const balances = space.balances();
  const accounts = space.accounts(false).map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    subtype: a.subtype,
    currency: a.currency,
    archived: false,
    isSystem: a.isSystem,
    balance: balances.get(a.id) ?? 0,
  }));
  const entries = space.listEntries({ limit: 60 }).entries.map((e) => ({
    id: e.id,
    seq: e.seq,
    date: e.date,
    description: e.description,
    kind: e.kind,
    currency: e.currency,
    gross: e.gross,
    reversedById: e.reversedById,
    reversesId: e.reversesId,
    lines: e.lines.map((l) => ({ accountId: l.accountId, accountName: l.accountName, accountType: l.accountType, amount: l.amount })),
  }));
  const pf = portfolioSummary(space, today);
  const data = {
    generatedFor: today,
    notice: 'Entirely fictional synthetic data generated from the MIDAS showcase seed. No real person, institution or account.',
    persona: SHOWCASE_PERSONA,
    cityName: SHOWCASE_CITY,
    currency: space.baseCurrency,
    today,
    month,
    accounts,
    snapshot: snapshot(space, today),
    flows: monthlyFlows(space, addMonthsToMonth(month, -11), month),
    budgets: budgetStatus(space, month),
    goals: listGoals(space, false, today).map(({ movements, ...g }) => ({ ...g, movements: movements.slice(-3) })),
    due: dueOccurrences(space, today, 14),
    topCategories: categoryTotals(space, monthStart(month), today, 'expense').slice(0, 6),
    entries,
    events: space.recentEvents(12),
    latestSeq: space.latestEventSeq(),
    baseline: buildBaseline(space, { today, lookbackMonths: 6, months: 12 }).baseline,
    portfolio: { marketValue: pf.marketValue, costBasis: pf.costBasisPriced, unrealized: pf.unrealized, unrealizedBp: pf.unrealizedBp, allocation: pf.allocation },
    report: report.report ? { title: report.report.title, summary: report.report.summary, findings: report.report.findings.slice(0, 6), suggestions: report.report.suggestions, disclaimer: report.report.disclaimer } : null,
  };
  if (!space.verifyIntegrity().ok) throw new Error('Synthetic showcase failed integrity check');
  space.close();
  const json = JSON.stringify(data);
  writeFileSync(out, `${json}\n`);
  console.log(`Showcase data for ${today}: ${(json.length / 1024).toFixed(0)} KB → ${out}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
