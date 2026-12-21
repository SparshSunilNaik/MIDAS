/**
 * Manual portfolio tracker — an OFF-LEDGER module.
 *
 * Holdings, trades and prices live in their own tables and never create journal entries.
 * If an investment purchase was also recorded in the ledger (e.g. a transfer to an
 * "Investments" asset account), the ledger shows it at book value while this module shows the
 * manually-priced market value; the two are reported separately and never silently summed.
 * Prices are user-entered only (source = 'manual'); no market data is fetched or fabricated.
 */
import { monthEnd, monthRange, todayIn } from '../core/dates.ts';
import { newId } from '../core/ids.ts';
import { isValidDate, LedgerError } from '../core/ledger.ts';
import { assertMinor, formatDecimal, isSupportedCurrency, MoneyError, parseDecimal } from '../core/money.ts';
import { ASSET_CLASSES, type AssetClass, allocationBp, averageCost, marketValue, replayTrades, type Trade } from '../core/portfolio.ts';
import type { Actor, Space } from './space.ts';
import { all, get, nowIso, run, tx } from './sqlite.ts';

interface HoldingRow {
  id: string;
  name: string;
  symbol: string | null;
  asset_class: string;
  currency: string;
  created_at: string;
  archived: number;
}
interface TradeRow {
  id: string;
  holding_id: string;
  date: string;
  side: 'buy' | 'sell';
  quantity: string;
  unit_price: string;
  fees_minor: number;
  created_at: string;
}
interface PriceRow {
  id: string;
  holding_id: string;
  date: string;
  unit_price: string;
  source: string;
  created_at: string;
}

export interface HoldingView {
  id: string;
  name: string;
  symbol: string | null;
  assetClass: AssetClass;
  currency: string;
  archived: boolean;
  quantity: string;
  costBasis: number;
  avgCost: string | null;
  lastPrice: { price: string; date: string; source: string } | null;
  marketValue: number | null;
  unrealized: number | null;
  unrealizedBp: number | null;
  realized: number;
  status: 'priced' | 'unpriced' | 'closed';
  trades: { id: string; date: string; side: 'buy' | 'sell'; quantity: string; unitPrice: string; fees: number }[];
}

function toTrade(r: TradeRow): Trade {
  return { date: r.date, side: r.side, quantity: parseDecimal(r.quantity), unitPrice: parseDecimal(r.unit_price), fees: r.fees_minor };
}

function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof MoneyError) throw new LedgerError('invalid_trade', e.message);
    throw e;
  }
}

export function createHolding(
  space: Space,
  input: { name: string; symbol?: string | null; assetClass: string; currency?: string },
  actor: Actor = 'user',
) {
  const name = input.name.trim();
  if (!name || name.length > 80) throw new LedgerError('invalid_name', 'Holding name must be 1–80 characters');
  const symbol = input.symbol?.trim().toUpperCase() || null;
  if (symbol && (symbol.length > 20 || !/^[A-Z0-9.\-_:]+$/.test(symbol))) throw new LedgerError('invalid_symbol', 'Symbol may contain A–Z, 0–9 and . - _ : (max 20)');
  if (!(ASSET_CLASSES as readonly string[]).includes(input.assetClass)) throw new LedgerError('invalid_asset_class', `Asset class must be one of ${ASSET_CLASSES.join(', ')}`);
  const currency = input.currency ?? space.baseCurrency;
  if (!isSupportedCurrency(currency)) throw new LedgerError('invalid_currency', `Unsupported currency ${currency}`);
  const id = newId('hld');
  tx(space.db, () => {
    run(space.db, 'INSERT INTO holdings (id, name, symbol, asset_class, currency, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, name, symbol, input.assetClass, currency, nowIso());
    space.audit(actor, 'holding.created', 'holding', id, { name, symbol, assetClass: input.assetClass, currency });
  });
  return getHolding(space, id)!;
}

export function archiveHolding(space: Space, id: string, archived: boolean, actor: Actor = 'user') {
  if (!get<HoldingRow>(space.db, 'SELECT * FROM holdings WHERE id = ?', id)) throw new LedgerError('not_found', 'Holding not found');
  run(space.db, 'UPDATE holdings SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
  space.audit(actor, 'holding.updated', 'holding', id, { archived });
  return getHolding(space, id)!;
}

function tradesFor(space: Space, holdingId: string, asOf?: string): TradeRow[] {
  return asOf
    ? all<TradeRow>(space.db, 'SELECT * FROM holding_trades WHERE holding_id = ? AND date <= ? ORDER BY date, created_at, id', holdingId, asOf)
    : all<TradeRow>(space.db, 'SELECT * FROM holding_trades WHERE holding_id = ? ORDER BY date, created_at, id', holdingId);
}

function priceOnOrBefore(space: Space, holdingId: string, date: string): PriceRow | undefined {
  return get<PriceRow>(
    space.db,
    'SELECT * FROM holding_prices WHERE holding_id = ? AND date <= ? ORDER BY date DESC, created_at DESC LIMIT 1',
    holdingId,
    date,
  );
}

export function recordTrade(
  space: Space,
  holdingId: string,
  input: { date: string; side: 'buy' | 'sell'; quantity: string; unitPrice: string; fees?: number },
  actor: Actor = 'user',
) {
  const h = get<HoldingRow>(space.db, 'SELECT * FROM holdings WHERE id = ?', holdingId);
  if (!h) throw new LedgerError('not_found', 'Holding not found');
  if (!isValidDate(input.date)) throw new LedgerError('invalid_date', 'Invalid trade date');
  if (input.side !== 'buy' && input.side !== 'sell') throw new LedgerError('invalid_side', 'Side must be buy or sell');
  const fees = input.fees ?? 0;
  assertMinor(fees, 'fees');
  if (fees < 0) throw new LedgerError('invalid_amount', 'Fees cannot be negative');
  const qty = wrap(() => parseDecimal(input.quantity));
  const price = wrap(() => parseDecimal(input.unitPrice));
  if (qty <= 0n) throw new LedgerError('invalid_quantity', 'Quantity must be greater than zero');
  if (price < 0n) throw new LedgerError('invalid_price', 'Price cannot be negative');
  const id = newId('trd');
  return tx(space.db, () => {
    run(
      space.db,
      'INSERT INTO holding_trades (id, holding_id, date, side, quantity, unit_price, fees_minor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      holdingId,
      input.date,
      input.side,
      formatDecimal(qty),
      formatDecimal(price),
      fees,
      nowIso(),
    );
    // Re-validate the full chronological history: a sell may never exceed units held at that date.
    wrap(() => replayTrades(tradesFor(space, holdingId).map(toTrade), h.currency));
    space.audit(actor, 'holding.trade', 'holding', holdingId, { tradeId: id, ...input, quantity: formatDecimal(qty), unitPrice: formatDecimal(price), fees });
    return getHolding(space, holdingId)!;
  });
}

export function recordPrice(space: Space, holdingId: string, input: { date: string; unitPrice: string }, actor: Actor = 'user') {
  if (!get<HoldingRow>(space.db, 'SELECT * FROM holdings WHERE id = ?', holdingId)) throw new LedgerError('not_found', 'Holding not found');
  if (!isValidDate(input.date)) throw new LedgerError('invalid_date', 'Invalid price date');
  const price = wrap(() => parseDecimal(input.unitPrice));
  if (price < 0n) throw new LedgerError('invalid_price', 'Price cannot be negative');
  const id = newId('prc');
  tx(space.db, () => {
    run(
      space.db,
      "INSERT INTO holding_prices (id, holding_id, date, unit_price, source, created_at) VALUES (?, ?, ?, ?, 'manual', ?)",
      id,
      holdingId,
      input.date,
      formatDecimal(price),
      nowIso(),
    );
    space.audit(actor, 'holding.price', 'holding', holdingId, { priceId: id, date: input.date, unitPrice: formatDecimal(price), source: 'manual' });
  });
  return getHolding(space, holdingId)!;
}

function view(space: Space, h: HoldingRow, asOf: string): HoldingView {
  const trades = tradesFor(space, h.id, asOf);
  const pos = replayTrades(trades.map(toTrade), h.currency);
  const p = priceOnOrBefore(space, h.id, asOf);
  const price = p ? parseDecimal(p.unit_price) : null;
  const closed = pos.quantity === 0n;
  const mv = closed ? 0 : marketValue(pos.quantity, price, h.currency);
  const unrealized = mv === null ? null : mv - pos.costBasis;
  return {
    id: h.id,
    name: h.name,
    symbol: h.symbol,
    assetClass: h.asset_class as AssetClass,
    currency: h.currency,
    archived: !!h.archived,
    quantity: formatDecimal(pos.quantity),
    costBasis: pos.costBasis,
    avgCost: averageCost(pos, h.currency),
    lastPrice: p ? { price: p.unit_price, date: p.date, source: p.source } : null,
    marketValue: mv,
    unrealized,
    unrealizedBp: unrealized !== null && pos.costBasis > 0 ? Math.round((unrealized * 10_000) / pos.costBasis) : null,
    realized: pos.realized,
    status: closed ? 'closed' : mv === null ? 'unpriced' : 'priced',
    trades: trades.map((t) => ({ id: t.id, date: t.date, side: t.side, quantity: t.quantity, unitPrice: t.unit_price, fees: t.fees_minor })),
  };
}

export function getHolding(space: Space, id: string, asOf = todayIn()): HoldingView | null {
  const h = get<HoldingRow>(space.db, 'SELECT * FROM holdings WHERE id = ?', id);
  return h ? view(space, h, asOf) : null;
}

export function listHoldings(space: Space, opts: { asOf?: string; includeArchived?: boolean } = {}): HoldingView[] {
  const asOf = opts.asOf ?? todayIn();
  return all<HoldingRow>(space.db, `SELECT * FROM holdings ${opts.includeArchived ? '' : 'WHERE archived = 0'} ORDER BY name`).map((h) => view(space, h, asOf));
}

/**
 * Totals are reported in the space's base currency only. Holdings in other currencies are
 * listed separately because no exchange rate is inferred.
 */
export function portfolioSummary(space: Space, asOf = todayIn()) {
  const currency = space.baseCurrency;
  const holdings = listHoldings(space, { asOf });
  const base = holdings.filter((h) => h.currency === currency);
  const priced = base.filter((h) => h.status === 'priced');
  const marketValueTotal = priced.reduce((s, h) => s + (h.marketValue ?? 0), 0);
  const pricedCost = priced.reduce((s, h) => s + h.costBasis, 0);
  const byClass = new Map<string, number>();
  for (const h of priced) byClass.set(h.assetClass, (byClass.get(h.assetClass) ?? 0) + (h.marketValue ?? 0));
  return {
    currency,
    asOf,
    marketValue: marketValueTotal,
    costBasisPriced: pricedCost,
    costBasisTotal: base.filter((h) => h.status !== 'closed').reduce((s, h) => s + h.costBasis, 0),
    unrealized: marketValueTotal - pricedCost,
    unrealizedBp: pricedCost > 0 ? Math.round(((marketValueTotal - pricedCost) * 10_000) / pricedCost) : null,
    realized: base.reduce((s, h) => s + h.realized, 0),
    pricedCount: priced.length,
    unpricedCount: base.filter((h) => h.status === 'unpriced').length,
    allocation: allocationBp([...byClass.entries()].map(([key, value]) => ({ key, value }))).sort((a, b) => b.value - a.value),
    otherCurrencyHoldings: holdings.filter((h) => h.currency !== currency).map((h) => ({ id: h.id, name: h.name, currency: h.currency, marketValue: h.marketValue })),
    priceSource: 'manual' as const,
    note: 'Values use manually entered prices only. Unpriced holdings are excluded from market value, never estimated.',
  };
}

/** Month-end valuation snapshots (base currency) using the latest price on/before each month end. */
export function valuationHistory(space: Space, fromMonth: string, toMonth: string) {
  const currency = space.baseCurrency;
  const hs = all<HoldingRow>(space.db, 'SELECT * FROM holdings WHERE currency = ?', currency);
  return monthRange(fromMonth, toMonth).map((month) => {
    const end = monthEnd(month);
    let value = 0;
    let cost = 0;
    let unpriced = 0;
    for (const h of hs) {
      const pos = replayTrades(tradesFor(space, h.id, end).map(toTrade), currency);
      if (pos.quantity === 0n) continue;
      const p = priceOnOrBefore(space, h.id, end);
      if (!p) {
        unpriced++;
        continue;
      }
      value += marketValue(pos.quantity, parseDecimal(p.unit_price), currency)!;
      cost += pos.costBasis;
    }
    return { month, value, costBasis: cost, unrealized: value - cost, unpricedHoldings: unpriced };
  });
}
