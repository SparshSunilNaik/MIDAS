import { describe, expect, it } from 'vitest';
import { journeyForEvent } from '../../src/core/city.ts';
import {
  type Account,
  isValidDate,
  LedgerError,
  naturalBalance,
  operationToDraft,
  reversalDraft,
  validateDraft,
} from '../../src/core/ledger.ts';

const A = (id: string, type: Account['type'], subtype = 'other', currency = 'INR'): Account => ({
  id,
  name: id,
  type,
  subtype,
  currency,
  archived: false,
  isSystem: false,
});
const accounts = new Map<string, Account>(
  [
    A('bank', 'asset', 'bank'),
    A('cash', 'asset', 'cash'),
    A('usd', 'asset', 'bank', 'USD'),
    A('card', 'liability', 'credit_card'),
    A('loan', 'liability', 'loan'),
    A('salary', 'income', 'category'),
    A('food', 'expense', 'category'),
    A('interest', 'expense', 'category'),
    A('eq', 'equity', 'opening'),
    { ...A('old', 'asset', 'bank'), archived: true },
  ].map((a) => [a.id, a]),
);

describe('validateDraft', () => {
  const ok = {
    date: '2026-03-01',
    description: 'Lunch',
    kind: 'expense' as const,
    currency: 'INR',
    lines: [
      { accountId: 'food', amount: 25000 },
      { accountId: 'bank', amount: -25000 },
    ],
  };
  it('accepts a balanced entry', () => {
    expect(() => validateDraft(ok, accounts)).not.toThrow();
  });
  const cases: Array<[string, object, string]> = [
    ['unbalanced', { lines: [{ accountId: 'food', amount: 25000 }, { accountId: 'bank', amount: -24999 }] }, 'unbalanced'],
    ['single line', { lines: [{ accountId: 'food', amount: 0 }] }, 'too_few_lines'],
    ['zero line', { lines: [{ accountId: 'food', amount: 0 }, { accountId: 'bank', amount: 0 }] }, 'zero_line'],
    ['fractional', { lines: [{ accountId: 'food', amount: 0.5 }, { accountId: 'bank', amount: -0.5 }] }, 'invalid_amount'],
    ['unknown account', { lines: [{ accountId: 'nope', amount: 1 }, { accountId: 'bank', amount: -1 }] }, 'unknown_account'],
    ['archived', { lines: [{ accountId: 'old', amount: 1 }, { accountId: 'bank', amount: -1 }] }, 'archived_account'],
    ['currency mix', { lines: [{ accountId: 'usd', amount: 1 }, { accountId: 'bank', amount: -1 }] }, 'currency_mismatch'],
    ['bad date', { date: '2026-02-30' }, 'invalid_date'],
    ['empty desc', { description: '   ' }, 'invalid_description'],
    ['bad currency', { currency: 'ZZZ' }, 'invalid_currency'],
  ];
  for (const [name, patch, code] of cases) {
    it(`rejects ${name}`, () => {
      try {
        validateDraft({ ...ok, ...patch }, accounts);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(LedgerError);
        expect((e as LedgerError).code).toBe(code);
      }
    });
  }
});

describe('operations', () => {
  const base = { date: '2026-03-01', description: 'x' };
  it('income debits the asset and credits income', () => {
    const d = operationToDraft({ ...base, type: 'income', amount: 100, accountId: 'bank', categoryId: 'salary' }, accounts);
    expect(d.lines).toEqual([
      { accountId: 'bank', amount: 100 },
      { accountId: 'salary', amount: -100 },
    ]);
  });
  it('expense on a credit card increases the liability', () => {
    const d = operationToDraft({ ...base, type: 'expense', amount: 100, accountId: 'card', categoryId: 'food' }, accounts);
    expect(d.lines).toEqual([
      { accountId: 'food', amount: 100 },
      { accountId: 'card', amount: -100 },
    ]);
    // natural balance of the card becomes +100 owed
    expect(naturalBalance('liability', -100)).toBe(100);
  });
  it('transfer touches no income or expense account', () => {
    const d = operationToDraft({ ...base, type: 'transfer', amount: 500, fromAccountId: 'bank', toAccountId: 'cash' }, accounts);
    expect(d.kind).toBe('transfer');
    for (const l of d.lines) expect(['asset', 'liability']).toContain(accounts.get(l.accountId)!.type);
  });
  it('rejects transfers to the same account and wrong account types', () => {
    expect(() =>
      operationToDraft({ ...base, type: 'transfer', amount: 5, fromAccountId: 'bank', toAccountId: 'bank' }, accounts),
    ).toThrow(/differ/);
    expect(() =>
      operationToDraft({ ...base, type: 'expense', amount: 5, accountId: 'bank', categoryId: 'salary' }, accounts),
    ).toThrow(/Expense category/);
    expect(() =>
      operationToDraft({ ...base, type: 'income', amount: -5, accountId: 'bank', categoryId: 'salary' }, accounts),
    ).toThrow(/greater than zero/);
  });
  it('repayment splits principal and interest', () => {
    const d = operationToDraft(
      { ...base, type: 'repayment', amount: 10000, interest: 1200, liabilityId: 'loan', accountId: 'bank', interestCategoryId: 'interest' },
      accounts,
    );
    expect(d.lines).toEqual([
      { accountId: 'loan', amount: 8800 },
      { accountId: 'interest', amount: 1200 },
      { accountId: 'bank', amount: -10000 },
    ]);
  });
  it('opening balance for a liability credits the liability', () => {
    const d = operationToDraft({ ...base, type: 'opening', amount: 5000, accountId: 'loan', equityId: 'eq' }, accounts);
    expect(d.lines).toEqual([
      { accountId: 'loan', amount: -5000 },
      { accountId: 'eq', amount: 5000 },
    ]);
  });
  it('reversal mirrors every line', () => {
    const r = reversalDraft(
      { id: 'je1', date: '2026-01-01', description: 'Lunch', currency: 'INR', lines: [{ accountId: 'food', amount: 7 }, { accountId: 'bank', amount: -7 }] },
      '2026-01-02',
      'typo',
    );
    expect(r.lines.map((l) => l.amount)).toEqual([-7, 7]);
    expect(r.reversesId).toBe('je1');
  });
});

describe('dates', () => {
  it('validates calendar dates including leap years', () => {
    expect(isValidDate('2024-02-29')).toBe(true);
    expect(isValidDate('2025-02-29')).toBe(false);
    expect(isValidDate('2025-13-01')).toBe(false);
    expect(isValidDate('25-01-01')).toBe(false);
  });
});

describe('city journeys', () => {
  const ref = (type: Account['type'], subtype = 'category') => ({ id: 'x', name: 'x', type, subtype });
  it('expense travels from treasury to the expense market', () => {
    const j = journeyForEvent({ type: 'entry.posted', payload: { kind: 'expense', from: ref('asset', 'bank'), to: ref('expense') } });
    expect(j).toMatchObject({ agent: 'courier', from: 'treasury', to: 'expenses' });
  });
  it('income travels from the income tower to treasury', () => {
    const j = journeyForEvent({ type: 'entry.posted', payload: { kind: 'income', from: ref('income'), to: ref('asset', 'bank') } });
    expect(j).toMatchObject({ from: 'income', to: 'treasury' });
  });
  it('card repayment goes to the debt office', () => {
    const j = journeyForEvent({ type: 'entry.posted', payload: { kind: 'transfer', from: ref('asset', 'bank'), to: ref('liability', 'credit_card') } });
    expect(j).toMatchObject({ from: 'treasury', to: 'debt' });
  });
  it('investment transfer goes to the observatory', () => {
    const j = journeyForEvent({ type: 'entry.posted', payload: { kind: 'transfer', from: ref('asset', 'bank'), to: ref('asset', 'investment') } });
    expect(j?.to).toBe('investments');
  });
  it('reversals are carried by the archivist and AI reports by the researcher', () => {
    expect(journeyForEvent({ type: 'entry.reversed', payload: { from: ref('expense'), to: ref('asset', 'bank') } })?.agent).toBe('archivist');
    expect(journeyForEvent({ type: 'ai.report', payload: {} })).toMatchObject({ agent: 'researcher', to: 'council' });
    expect(journeyForEvent({ type: 'goal.contributed', payload: {} })).toMatchObject({ agent: 'gardener', to: 'savings' });
  });
});
