import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openSpace, type Space } from '../../src/db/index.ts';

/** Create an isolated throwaway space database. Never touches real user data. */
export function tempSpace(): { space: Space; dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'midas-test-'));
  const space = openSpace(join(dir, 'space.db'), 'INR');
  space.setMeta('base_currency', 'INR');
  return {
    space,
    dir,
    cleanup: () => {
      space.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function basicChart(space: Space) {
  const bank = space.createAccount({ name: 'Bank', type: 'asset', subtype: 'bank' });
  const wallet = space.createAccount({ name: 'Wallet', type: 'asset', subtype: 'cash' });
  const card = space.createAccount({ name: 'Card', type: 'liability', subtype: 'credit_card' });
  const salary = space.createAccount({ name: 'Salary', type: 'income' });
  const food = space.createAccount({ name: 'Food', type: 'expense' });
  const rent = space.createAccount({ name: 'Rent', type: 'expense' });
  const interest = space.createAccount({ name: 'Interest', type: 'expense' });
  const loan = space.createAccount({ name: 'Loan', type: 'liability', subtype: 'loan' });
  const equity = space.openingEquity();
  return { bank, wallet, card, salary, food, rent, interest, loan, equity };
}
