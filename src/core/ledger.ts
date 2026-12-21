/**
 * Pure double-entry ledger rules. No I/O lives here: the persistence layer calls these
 * functions to validate and construct journal entries before committing them atomically.
 *
 * Sign convention for journal lines: positive amount = DEBIT, negative amount = CREDIT.
 * A journal balances when the signed line amounts sum to exactly zero.
 */
import { assertMinor, isSupportedCurrency, MAX_AMOUNT_MINOR, MoneyError, sumMinor } from './money.ts';

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Finer classification used for UX and city mapping. */
export const ACCOUNT_SUBTYPES = {
  asset: ['cash', 'bank', 'wallet', 'savings', 'investment', 'receivable', 'other'],
  liability: ['credit_card', 'loan', 'payable', 'other'],
  equity: ['opening', 'retained', 'other'],
  income: ['category'],
  expense: ['category'],
} as const satisfies Record<AccountType, readonly string[]>;

export type AccountSubtype = (typeof ACCOUNT_SUBTYPES)[AccountType][number];

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  subtype: string;
  currency: string;
  archived: boolean;
  isSystem: boolean;
  icon?: string | null;
  color?: string | null;
}

export const ENTRY_KINDS = [
  'income',
  'expense',
  'transfer',
  'borrow',
  'repayment',
  'opening',
  'reversal',
  'adjustment',
  'general',
  'refund',
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const ENTRY_SOURCES = ['manual', 'import', 'recurring', 'ai_proposal', 'showcase', 'restore'] as const;
export type EntrySource = (typeof ENTRY_SOURCES)[number];

export interface LineInput {
  accountId: string;
  /** Signed minor units: + debit, − credit. */
  amount: number;
  memo?: string | null;
}

export interface JournalDraft {
  date: string; // YYYY-MM-DD (user-supplied transaction date)
  description: string;
  kind: EntryKind;
  currency: string;
  lines: LineInput[];
  payee?: string | null;
  memo?: string | null;
  reversesId?: string | null;
}

export class LedgerError extends Error {
  override name = 'LedgerError';
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function normalSide(type: AccountType): 'debit' | 'credit' {
  return type === 'asset' || type === 'expense' ? 'debit' : 'credit';
}

/** Convert a raw signed (debit-positive) sum into the account's natural-sign balance. */
export function naturalBalance(type: AccountType, signedSum: number): number {
  return normalSide(type) === 'debit' ? signedSum : 0 - signedSum;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDate(date: string): boolean {
  const m = DATE_RE.exec(date);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return false;
  const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= dim;
}

export function validateDraft(draft: JournalDraft, accounts: ReadonlyMap<string, Account>): void {
  const fail = (code: string, msg: string): never => {
    throw new LedgerError(code, msg);
  };
  if (!isValidDate(draft.date)) fail('invalid_date', `Invalid transaction date: ${draft.date}`);
  const desc = (draft.description ?? '').trim();
  if (desc.length === 0) fail('invalid_description', 'Description is required');
  if (desc.length > 200) fail('invalid_description', 'Description must be at most 200 characters');
  if (!isSupportedCurrency(draft.currency)) fail('invalid_currency', `Unsupported currency: ${draft.currency}`);
  if (!Array.isArray(draft.lines) || draft.lines.length < 2) {
    fail('too_few_lines', 'A journal entry needs at least two lines');
  }
  if (draft.lines.length > 100) fail('too_many_lines', 'A journal entry may have at most 100 lines');
  for (const [i, line] of draft.lines.entries()) {
    try {
      assertMinor(line.amount, `line ${i + 1} amount`);
    } catch (e) {
      fail('invalid_amount', (e as MoneyError).message);
    }
    if (line.amount === 0) fail('zero_line', `Line ${i + 1} has a zero amount`);
    if (Math.abs(line.amount) > MAX_AMOUNT_MINOR) {
      fail('amount_too_large', `Line ${i + 1} exceeds the per-amount ceiling of 10^14 minor units`);
    }
    const acct = accounts.get(line.accountId);
    if (!acct) fail('unknown_account', `Line ${i + 1} references an unknown account`);
    else {
      if (acct.archived) fail('archived_account', `Account "${acct.name}" is archived`);
      if (acct.currency !== draft.currency) {
        fail(
          'currency_mismatch',
          `Account "${acct.name}" is in ${acct.currency}; this entry is in ${draft.currency}. ` +
            'Cross-currency entries require an explicit exchange-rate policy and are not supported yet.',
        );
      }
    }
  }
  let total = 0;
  try {
    total = sumMinor(draft.lines.map((l) => l.amount));
  } catch (e) {
    fail('overflow', (e as MoneyError).message);
  }
  if (total !== 0) {
    fail('unbalanced', `Entry is unbalanced: debits and credits differ by ${total} minor units`);
  }
}

/** Sum of debits (= sum of credits) of a balanced entry. */
export function grossAmount(lines: readonly LineInput[]): number {
  return sumMinor(lines.filter((l) => l.amount > 0).map((l) => l.amount));
}

// ----------------------------------------------------------------------------------
// High-level operations → journal drafts
// ----------------------------------------------------------------------------------

export interface OperationBase {
  date: string;
  description: string;
  amount: number; // positive minor units
  payee?: string | null;
  memo?: string | null;
}

export type Operation =
  | (OperationBase & { type: 'income'; accountId: string; categoryId: string })
  | (OperationBase & { type: 'expense'; accountId: string; categoryId: string })
  /** Money returned for an earlier purchase: reduces that category's spending (it is not income). */
  | (OperationBase & { type: 'refund'; accountId: string; categoryId: string })
  | (OperationBase & { type: 'transfer'; fromAccountId: string; toAccountId: string })
  | (OperationBase & { type: 'borrow'; liabilityId: string; accountId: string })
  | (OperationBase & {
      type: 'repayment';
      liabilityId: string;
      accountId: string;
      /** Optional interest portion included in `amount`, booked to an expense category. */
      interest?: number;
      interestCategoryId?: string | null;
    })
  | (OperationBase & {
      type: 'opening';
      accountId: string;
      equityId: string;
      /** For opening balances the amount is the natural balance and may be negative (overdraft). */
    });

function need(acct: Account | undefined, types: AccountType[], role: string): Account {
  if (!acct) throw new LedgerError('unknown_account', `Unknown ${role} account`);
  if (!types.includes(acct.type)) {
    throw new LedgerError('wrong_account_type', `${role} must be a ${types.join(' or ')} account (got ${acct.type})`);
  }
  return acct;
}

/** Translate a user-facing operation into a balanced journal draft. */
export function operationToDraft(op: Operation, accounts: ReadonlyMap<string, Account>): JournalDraft {
  assertMinor(op.amount);
  if (op.type !== 'opening' && op.amount <= 0) {
    throw new LedgerError('invalid_amount', 'Amount must be greater than zero');
  }
  if (op.type === 'opening' && op.amount === 0) throw new LedgerError('invalid_amount', 'Opening balance cannot be zero');
  const base = { date: op.date, description: op.description, payee: op.payee ?? null, memo: op.memo ?? null };
  switch (op.type) {
    case 'income': {
      const a = need(accounts.get(op.accountId), ['asset', 'liability'], 'Receiving');
      need(accounts.get(op.categoryId), ['income'], 'Income category');
      return {
        ...base,
        kind: 'income',
        currency: a.currency,
        lines: [
          { accountId: a.id, amount: op.amount },
          { accountId: op.categoryId, amount: -op.amount },
        ],
      };
    }
    case 'expense': {
      const a = need(accounts.get(op.accountId), ['asset', 'liability'], 'Paying');
      need(accounts.get(op.categoryId), ['expense'], 'Expense category');
      return {
        ...base,
        kind: 'expense',
        currency: a.currency,
        lines: [
          { accountId: op.categoryId, amount: op.amount },
          { accountId: a.id, amount: -op.amount },
        ],
      };
    }
    case 'refund': {
      const a = need(accounts.get(op.accountId), ['asset', 'liability'], 'Receiving');
      need(accounts.get(op.categoryId), ['expense'], 'Refunded expense category');
      return {
        ...base,
        kind: 'refund',
        currency: a.currency,
        lines: [
          { accountId: a.id, amount: op.amount },
          { accountId: op.categoryId, amount: -op.amount },
        ],
      };
    }
    case 'transfer': {
      if (op.fromAccountId === op.toAccountId) {
        throw new LedgerError('same_account', 'Source and destination must differ');
      }
      const from = need(accounts.get(op.fromAccountId), ['asset', 'liability'], 'Source');
      need(accounts.get(op.toAccountId), ['asset', 'liability'], 'Destination');
      return {
        ...base,
        kind: 'transfer',
        currency: from.currency,
        lines: [
          { accountId: op.toAccountId, amount: op.amount },
          { accountId: op.fromAccountId, amount: -op.amount },
        ],
      };
    }
    case 'borrow': {
      const l = need(accounts.get(op.liabilityId), ['liability'], 'Liability');
      need(accounts.get(op.accountId), ['asset'], 'Receiving');
      return {
        ...base,
        kind: 'borrow',
        currency: l.currency,
        lines: [
          { accountId: op.accountId, amount: op.amount },
          { accountId: op.liabilityId, amount: -op.amount },
        ],
      };
    }
    case 'repayment': {
      const l = need(accounts.get(op.liabilityId), ['liability'], 'Liability');
      need(accounts.get(op.accountId), ['asset'], 'Paying');
      const interest = op.interest ?? 0;
      assertMinor(interest, 'interest');
      if (interest < 0 || interest >= op.amount) {
        throw new LedgerError('invalid_amount', 'Interest must be ≥ 0 and less than the total payment');
      }
      const lines: LineInput[] = [{ accountId: op.liabilityId, amount: op.amount - interest }];
      if (interest > 0) {
        if (!op.interestCategoryId) throw new LedgerError('missing_category', 'Interest requires an expense category');
        need(accounts.get(op.interestCategoryId), ['expense'], 'Interest category');
        lines.push({ accountId: op.interestCategoryId, amount: interest });
      }
      lines.push({ accountId: op.accountId, amount: -op.amount });
      return { ...base, kind: 'repayment', currency: l.currency, lines };
    }
    case 'opening': {
      const a = need(accounts.get(op.accountId), ['asset', 'liability'], 'Account');
      need(accounts.get(op.equityId), ['equity'], 'Equity');
      // op.amount is the desired *natural* balance contribution.
      const signed = normalSide(a.type) === 'debit' ? op.amount : -op.amount;
      return {
        ...base,
        kind: 'opening',
        currency: a.currency,
        lines: [
          { accountId: a.id, amount: signed },
          { accountId: op.equityId, amount: -signed },
        ],
      };
    }
  }
}

/** Build the exact mirror entry that cancels `original`. */
export function reversalDraft(
  original: { id: string; date: string; description: string; currency: string; lines: readonly LineInput[] },
  date: string,
  reason: string,
): JournalDraft {
  return {
    date,
    description: `Reversal: ${original.description}`.slice(0, 200),
    kind: 'reversal',
    currency: original.currency,
    memo: reason || null,
    reversesId: original.id,
    lines: original.lines.map((l) => ({ accountId: l.accountId, amount: -l.amount, memo: l.memo ?? null })),
  };
}

export function assertBalanced(lines: readonly { amount: number }[]): void {
  if (sumMinor(lines.map((l) => l.amount)) !== 0) throw new LedgerError('unbalanced', 'Entry is unbalanced');
}

export { MoneyError };
