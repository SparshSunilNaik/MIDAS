import { describe, expect, it } from 'vitest';
import { parseDecimal } from '../../src/core/money.ts';
import { allocationBp, averageCost, marketValue, replayTrades, type Trade } from '../../src/core/portfolio.ts';

const t = (side: 'buy' | 'sell', qty: string, price: string, fees = 0, date = '2026-01-01'): Trade => ({
  date,
  side,
  quantity: parseDecimal(qty),
  unitPrice: parseDecimal(price),
  fees,
});

describe('average-cost replay', () => {
  it('computes realized gains net of fees (hand-checked)', () => {
    // buy 10 @ ₹100 + ₹20 fees  → cost ₹1,020
    // buy  5 @ ₹130             → cost ₹1,670, qty 15
    // sell 6 @ ₹150, ₹15 fees   → removed 1,670 × 6/15 = ₹668; proceeds ₹900 ⇒ realized 900 − 15 − 668 = ₹217
    const p = replayTrades([t('buy', '10', '100', 2_000), t('buy', '5', '130'), t('sell', '6', '150', 1_500)], 'INR');
    expect(p.quantity).toBe(parseDecimal('9'));
    expect(p.costBasis).toBe(100_200);
    expect(p.realized).toBe(21_700);
    // avg cost of the remaining 9 units = 1,002 / 9 = 111.33333333…
    expect(averageCost(p, 'INR')).toBe('111.33333333');
    // valued at ₹140 → ₹1,260
    expect(marketValue(p.quantity, parseDecimal('140'), 'INR')).toBe(126_000);
  });

  it('rounds the removed cost half-even exactly once', () => {
    // 2 units costing 5 paise in total; sell 1 → removed 2.5 → 2 (even); proceeds 2.5 → 2
    const p1 = replayTrades([t('buy', '2', '0.025'), t('sell', '1', '0.025')], 'INR');
    expect(p1.costBasis).toBe(3);
    expect(p1.realized).toBe(0);
    // selling the rest removes exactly all remaining cost
    const p2 = replayTrades([t('buy', '2', '0.025'), t('sell', '1', '0.025'), t('sell', '1', '0.025')], 'INR');
    expect(p2.quantity).toBe(0n);
    expect(p2.costBasis).toBe(0);
    expect(p2.realized).toBe(-1); // total proceeds 4 − total cost 5
    expect(averageCost(p2, 'INR')).toBeNull();
  });

  it('refuses to sell more than held', () => {
    expect(() => replayTrades([t('buy', '1', '10'), t('sell', '1.00000001', '10')], 'INR')).toThrow(/Cannot sell/);
    expect(() => replayTrades([t('sell', '1', '10')], 'INR')).toThrow(/Cannot sell/);
  });

  it('handles fractional crypto-style quantities', () => {
    // 0.5 BTC @ $60,000.50 → $30,000.25
    expect(marketValue(parseDecimal('0.5'), parseDecimal('60000.50'), 'USD')).toBe(3_000_025);
    expect(marketValue(parseDecimal('1'), null, 'USD')).toBeNull();
  });
});

describe('allocation', () => {
  it('sums to exactly 100%', () => {
    const a = allocationBp([
      { key: 'a', value: 1 },
      { key: 'b', value: 1 },
      { key: 'c', value: 1 },
    ]);
    expect(a.map((x) => x.bp)).toEqual([3334, 3333, 3333]);
    expect(allocationBp([{ key: 'x', value: 0 }])[0]!.bp).toBe(0);
    const b = allocationBp([
      { key: 'eq', value: 750 },
      { key: 'gold', value: 250 },
    ]);
    expect(b.map((x) => x.bp)).toEqual([7500, 2500]);
  });
});
