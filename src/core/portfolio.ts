/**
 * Pure portfolio maths for MANUALLY tracked holdings (average-cost method).
 *
 * Quantities and unit prices are exact decimals scaled by 10^QTY_SCALE (bigint). Money is in
 * integer minor units. Prices are only ever user-entered — nothing here fetches or invents
 * market data. Unpriced holdings report `null` values rather than a guess.
 */
import { currencyInfo, divRound, formatDecimal, MoneyError, QTY_SCALE, holdingValue as valueOfQty } from './money.ts';

export const ASSET_CLASSES = ['equity', 'mutual_fund', 'etf', 'bond', 'gold', 'crypto', 'cash', 'real_estate', 'other'] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];

export interface Trade {
  date: string;
  side: 'buy' | 'sell';
  quantity: bigint;
  unitPrice: bigint;
  fees: number;
}

export interface Position {
  quantity: bigint;
  /** Remaining cost basis of the open position (minor units, includes buy fees). */
  costBasis: number;
  /** Cumulative realized gain/loss (minor units, net of sell fees). */
  realized: number;
}

/**
 * Replay trades in order (callers sort by date then creation time).
 * Buy:  qty += q; cost += value(q, price) + fees
 * Sell: removed = round_half_even(cost × q / qty); realized += value(q, price) − fees − removed;
 *       cost −= removed; qty −= q     (selling the whole position removes exactly all cost)
 */
export function replayTrades(trades: readonly Trade[], currency: string): Position {
  let quantity = 0n;
  let cost = 0n;
  let realized = 0n;
  for (const t of trades) {
    if (t.quantity <= 0n) throw new MoneyError('Trade quantity must be positive');
    if (t.unitPrice < 0n) throw new MoneyError('Unit price cannot be negative');
    const gross = BigInt(valueOfQty(t.quantity, t.unitPrice, currency));
    if (t.side === 'buy') {
      quantity += t.quantity;
      cost += gross + BigInt(t.fees);
    } else {
      if (t.quantity > quantity) throw new MoneyError(`Cannot sell ${formatDecimal(t.quantity)} units; only ${formatDecimal(quantity)} held on ${t.date}`);
      const removed = divRound(cost * t.quantity, quantity, 'half-even');
      realized += gross - BigInt(t.fees) - removed;
      cost -= removed;
      quantity -= t.quantity;
    }
  }
  return { quantity, costBasis: Number(cost), realized: Number(realized) };
}

/** Average cost per unit as a decimal string (major units, up to QTY_SCALE digits). */
export function averageCost(position: Position, currency: string): string | null {
  if (position.quantity === 0n) return null;
  const { exponent } = currencyInfo(currency);
  const scaled = divRound(BigInt(position.costBasis) * 10n ** BigInt(2 * QTY_SCALE), position.quantity * 10n ** BigInt(exponent), 'half-even');
  return formatDecimal(scaled);
}

export function marketValue(quantity: bigint, unitPrice: bigint | null, currency: string): number | null {
  if (unitPrice === null) return null;
  return valueOfQty(quantity, unitPrice, currency);
}

/** Basis-point shares that sum to exactly 10 000 (largest remainder). */
export function allocationBp(values: { key: string; value: number }[]): { key: string; value: number; bp: number }[] {
  const total = values.reduce((s, v) => s + Math.max(v.value, 0), 0);
  if (total <= 0) return values.map((v) => ({ ...v, bp: 0 }));
  const raw = values.map((v) => {
    const num = BigInt(Math.max(v.value, 0)) * 10_000n;
    return { ...v, floor: Number(num / BigInt(total)), rem: Number(num % BigInt(total)) };
  });
  let left = 10_000 - raw.reduce((s, r) => s + r.floor, 0);
  const order = [...raw].sort((a, b) => b.rem - a.rem);
  const extra = new Set<string>();
  for (const r of order) {
    if (left <= 0) break;
    if (r.value > 0) {
      extra.add(r.key);
      left--;
    }
  }
  return raw.map((r) => ({ key: r.key, value: r.value, bp: r.floor + (extra.has(r.key) ? 1 : 0) }));
}
