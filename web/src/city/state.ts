/** Derive the city's visual state from authoritative overview data (never the reverse). */
import type { Overview } from '../lib/types.ts';
import type { BudgetLamp, CityState } from './world.ts';

export interface StateExplain {
  runwayMonths: number | null;
  avgExpense: number;
  avgIncome: number;
}

export function cityStateFrom(o: Overview, portfolioTrend: CityState['portfolioTrend'] = 'none'): { state: CityState; explain: StateExplain } {
  const full = o.flows.slice(0, -1).slice(-6); // complete months only
  const avgExpense = full.length ? Math.round(full.reduce((s, f) => s + f.expense, 0) / full.length) : 0;
  const avgIncome = full.length ? Math.round(full.reduce((s, f) => s + f.income, 0) / full.length) : 0;
  const liquid = o.snapshot.liquid;
  const runway = avgExpense > 0 ? liquid / avgExpense : null;
  const liquidTier = liquid <= 0 ? 0 : runway === null ? 3 : runway < 1 ? 1 : runway < 3 ? 2 : runway < 6 ? 3 : runway < 12 ? 4 : 5;
  const incomeLevel = avgIncome > 0 ? o.snapshot.monthIncome / avgIncome : o.snapshot.monthIncome > 0 ? 1 : 0;
  const liab = o.snapshot.liabilities;
  const debtTier = liab <= 0 ? 0 : avgIncome <= 0 ? 3 : Math.min(5, 1 + Math.floor(liab / Math.max(avgIncome, 1)));
  const archiveTier = Math.min(5, Math.floor(Math.log10(Math.max(1, o.latestSeq)) * 1.6));
  const stalls = [...o.budgets]
    .sort((a, b) => (b.ratioBp ?? 0) - (a.ratioBp ?? 0))
    .slice(0, 4)
    .map((b) => ({ label: b.categoryName, lamp: b.status as BudgetLamp }));
  while (stalls.length < 4 && o.topCategories[stalls.length]) {
    stalls.push({ label: o.topCategories[stalls.length]!.name, lamp: 'none' });
  }
  const recentNet = full.slice(-3).reduce((s, f) => s + f.net, 0);
  return {
    state: {
      liquidTier,
      incomeLevel,
      debtTier,
      archiveTier,
      stalls,
      goals: o.goals.slice(0, 4).map((g) => ({ id: g.id, name: g.name, stage: g.stage, visual: g.visual ?? 'bloom' })),
      portfolioTrend,
      forecastTrend: full.length === 0 ? 'none' : recentNet > 0 ? 'up' : recentNet < 0 ? 'down' : 'flat',
      councilOnline: [true, true, true, true],
    },
    explain: { runwayMonths: runway, avgExpense, avgIncome },
  };
}
