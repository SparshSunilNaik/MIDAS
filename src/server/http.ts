/** Shared HTTP helpers: typed context, JSON/zod parsing, error mapping, rate limiting. */
import type { Context } from 'hono';
import { z } from 'zod';
import { LedgerError } from '../core/ledger.ts';
import { currencyInfo, MoneyError, parseAmount } from '../core/money.ts';
import type { Space } from '../db/space.ts';
import type { Session, SpaceInfo, SystemStore } from './system.ts';

export interface AppEnv {
  Variables: {
    session: Session;
    space: Space;
    spaceInfo: SpaceInfo;
    system: SystemStore;
  };
}

export type Ctx = Context<AppEnv>;

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const LEDGER_STATUS: Record<string, number> = {
  not_found: 404,
  idempotency_conflict: 409,
  already_reversed: 409,
  duplicate_account: 409,
  already_decided: 409,
};

export function errorResponse(err: unknown): { status: number; body: { error: { code: string; message: string; issues?: unknown } } } {
  if (err instanceof HttpError) return { status: err.status, body: { error: { code: err.code, message: err.message } } };
  if (err instanceof LedgerError) return { status: LEDGER_STATUS[err.code] ?? 400, body: { error: { code: err.code, message: err.message } } };
  if (err instanceof MoneyError) return { status: 400, body: { error: { code: 'invalid_amount', message: err.message } } };
  if (err instanceof z.ZodError) {
    return {
      status: 400,
      body: {
        error: {
          code: 'invalid_request',
          message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
          issues: err.issues.map((i) => ({ path: i.path, message: i.message })),
        },
      },
    };
  }
  return { status: 500, body: { error: { code: 'internal', message: 'Something went wrong inside MIDAS. No changes were made by the failed request.' } } };
}

export async function body<T extends z.ZodType>(c: Ctx, schema: T): Promise<z.infer<T>> {
  const ct = c.req.header('content-type') ?? '';
  if (!ct.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'unsupported_media_type', 'Expected application/json');
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body is not valid JSON');
  }
  return schema.parse(raw);
}

export function query<T extends z.ZodType>(c: Ctx, schema: T): z.infer<T> {
  return schema.parse(c.req.query());
}

export function idempotencyKey(c: Ctx): string | null {
  const k = c.req.header('idempotency-key');
  if (!k) return null;
  if (!/^[A-Za-z0-9_\-:.]{8,128}$/.test(k)) throw new HttpError(400, 'invalid_idempotency_key', 'Idempotency-Key must be 8–128 safe characters');
  return k;
}

/** Parse a user-entered decimal amount for an account's currency into minor units. */
export function amountFor(value: string, currency: string): number {
  currencyInfo(currency);
  return parseAmount(value, currency);
}

export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
export const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM');
export const zId = z.string().min(3).max(64).regex(/^[A-Za-z0-9_-]+$/);
export const zAmount = z.string().trim().min(1).max(32);
export const zText = (max: number) => z.string().trim().max(max);

// ------------------------------------------------------------------ rate limiting
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => t > now - windowMs);
  if (arr.length >= limit) {
    buckets.set(key, arr);
    throw new HttpError(429, 'rate_limited', 'Too many requests. Please wait a moment and try again.');
  }
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 10_000) {
    for (const [k, v] of buckets) if (v.every((t) => t <= now - windowMs)) buckets.delete(k);
  }
}

export function resetRateLimits() {
  buckets.clear();
}
