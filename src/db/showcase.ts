/**
 * Synthetic showcase data. EVERYTHING here is fictional: the persona, the institutions,
 * the merchants and the amounts. It is generated deterministically from a fixed seed,
 * relative to "today", so the showcase always looks current. Nothing here is real data.
 */
import { addDays, addMonthsToMonth, daysInMonth, fmtDate, monthOf, parseDate } from '../core/dates.ts';
import type { Operation } from '../core/ledger.ts';
import { mulRatio } from '../core/money.ts';
import { createGoal, createRecurring, moveGoal, setBudget, settleOccurrence } from './planning.ts';
import { createHolding, recordPrice, recordTrade } from './portfolio.ts';
import { createScenario } from './scenarios.ts';
import type { Space } from './space.ts';

export const SHOWCASE_PERSONA = 'Ada Lumen (fictional)';
export const SHOWCASE_CITY = 'Aurelia';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rupees → paise. */
const R = (rupees: number) => Math.round(rupees * 100);

export interface StarterChart {
  [key: string]: string;
}

const EXPENSE_CATEGORIES = [
  'Rent',
  'Groceries',
  'Dining',
  'Transport',
  'Utilities',
  'Subscriptions',
  'Health',
  'Shopping',
  'Travel',
  'Education',
  'Gifts & Giving',
  'Loan Interest',
];
const INCOME_CATEGORIES = ['Salary', 'Freelance', 'Interest', 'Refunds'];

/** A sensible empty chart of accounts for a brand-new personal space (no balances). */
export function seedStarterChart(space: Space) {
  for (const name of INCOME_CATEGORIES.slice(0, 3)) space.createAccount({ name, type: 'income' }, 'system');
  for (const name of EXPENSE_CATEGORIES.filter((n) => n !== 'Loan Interest')) space.createAccount({ name, type: 'expense' }, 'system');
  space.openingEquity();
}

export function seedShowcase(space: Space, today: string): void {
  if (space.listEntries({ limit: 1 }).total > 0) throw new Error('Showcase space is not empty');
  space.setMeta('showcase', '1');
  space.setMeta('city_name', SHOWCASE_CITY);
  space.setMeta('persona', SHOWCASE_PERSONA);
  const rnd = mulberry32(2099);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const between = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));

  const acc = (name: string, type: 'asset' | 'liability', subtype: string) => space.createAccount({ name, type, subtype }, 'showcase');
  const aurum = acc('Aurum Savings', 'asset', 'savings');
  const meridian = acc('Meridian Current', 'asset', 'bank');
  const cash = acc('Pocket Cash', 'asset', 'cash');
  const upi = acc('Comet Wallet', 'asset', 'wallet');
  const fund = acc('Index Fund Account', 'asset', 'investment');
  const card = acc('Nimbus Credit Card', 'liability', 'credit_card');
  const loan = acc('Education Loan', 'liability', 'loan');
  const inc: Record<string, string> = {};
  for (const n of INCOME_CATEGORIES) inc[n] = space.createAccount({ name: n, type: 'income' }, 'showcase').id;
  const ex: Record<string, string> = {};
  for (const n of EXPENSE_CATEGORIES) ex[n] = space.createAccount({ name: n, type: 'expense' }, 'showcase').id;
  const equity = space.openingEquity();

  const currentMonth = monthOf(today);
  const startMonth = addMonthsToMonth(currentMonth, -13);
  const start = `${startMonth}-01`;
  const post = (op: Operation) => {
    if (op.date > today) return null;
    return space.postOperation(op, { source: 'showcase', actor: 'showcase', quiet: true });
  };
  const opening = (accountId: string, amount: number, description: string) =>
    post({ type: 'opening', date: start, description, amount, accountId, equityId: equity.id });

  opening(aurum.id, R(320_000), 'Opening balance — Aurum Savings');
  opening(meridian.id, R(48_500), 'Opening balance — Meridian Current');
  opening(cash.id, R(3_500), 'Opening balance — Pocket Cash');
  opening(upi.id, R(2_000), 'Opening balance — Comet Wallet');
  opening(fund.id, R(150_000), 'Opening balance — Index Fund Account');
  opening(loan.id, R(600_000), 'Opening balance — Education Loan');

  const grocers = ['Nimbus Grocers', 'Lumen Fresh Market', 'Orchard Lane Organics', 'Saffron Basket'];
  const diners = ['Neon Noodle Bar', 'Café Parallax', 'The Copper Kettle', 'Orbit Dosa House', 'Midnight Ramen Co.'];
  const rides = ['Orbit Transit', 'Glide Cabs', 'Metro Line 7', 'Volt Scooters'];
  const shops = ['Prism Electronics', 'Atlas Outfitters', 'Paperleaf Books', 'Kiln & Clay Homeware'];

  let loanBalance = R(600_000);
  let cardSpendPrev = 0;
  for (let i = 0; i <= 13; i++) {
    const month = addMonthsToMonth(startMonth, i);
    const { y, m } = parseDate(`${month}-01`);
    const dim = daysInMonth(y, m);
    const day = (d: number) => fmtDate(y, m, Math.min(d, dim));
    let cardSpend = 0;
    const raiseFactor = i >= 8 ? 1.08 : 1; // a fictional raise mid-way
    post({ type: 'income', date: day(1), description: 'Salary — Orbital Labs (fictional)', amount: R(Math.round(142_000 * raiseFactor)), accountId: meridian.id, categoryId: inc.Salary! });
    if (rnd() < 0.55) {
      post({ type: 'income', date: day(between(8, 26)), description: `Freelance — ${pick(['Glyph Studio', 'Vanta Press', 'Kite Analytics'])}`, amount: R(between(12, 42) * 1000), accountId: meridian.id, categoryId: inc.Freelance! });
    }
    if (m % 3 === 0) {
      post({ type: 'income', date: day(28), description: 'Quarterly interest — Aurum Savings', amount: R(between(2100, 2900)), accountId: aurum.id, categoryId: inc.Interest! });
    }
    // fixed costs
    post({ type: 'expense', date: day(3), description: 'Rent — Skyline Residences', amount: R(32_000), accountId: meridian.id, categoryId: ex.Rent! });
    post({ type: 'expense', date: day(10), description: 'Electricity & water — Aurelia Utilities', amount: R(between(2400, 4300)), accountId: meridian.id, categoryId: ex.Utilities! });
    post({ type: 'expense', date: day(12), description: 'Fibre internet — Photon Net', amount: R(999), accountId: meridian.id, categoryId: ex.Utilities! });
    for (const [d, name, amt] of [
      [6, 'Streaming — Lumina+', 649],
      [9, 'Cloud storage — Vault9', 199],
      [15, 'Music — Wavelength', 119],
    ] as const) {
      post({ type: 'expense', date: day(d), description: name, amount: R(amt), accountId: card.id, categoryId: ex.Subscriptions! });
      cardSpend += R(amt);
    }
    // groceries weekly
    for (const d of [2, 9, 16, 23, 29]) {
      if (d > dim) continue;
      const amount = R(between(1800, 4400));
      const viaCard = rnd() < 0.5;
      post({ type: 'expense', date: day(d), description: pick(grocers), amount, accountId: viaCard ? card.id : upi.id, categoryId: ex.Groceries! });
      if (viaCard) cardSpend += amount;
    }
    // dining (heavier in the current month to trigger a budget warning)
    const meals = i === 13 ? 9 : between(5, 9);
    for (let k = 0; k < meals; k++) {
      const amount = R(between(380, 2200));
      post({ type: 'expense', date: day(between(1, dim)), description: pick(diners), amount, accountId: card.id, categoryId: ex.Dining! });
      cardSpend += amount;
    }
    // transport
    for (let k = 0; k < between(8, 14); k++) {
      post({ type: 'expense', date: day(between(1, dim)), description: pick(rides), amount: R(between(60, 640)), accountId: upi.id, categoryId: ex.Transport! });
    }
    // shopping
    for (let k = 0; k < between(1, 3); k++) {
      const amount = R(between(900, 7800));
      post({ type: 'expense', date: day(between(4, dim)), description: pick(shops), amount, accountId: card.id, categoryId: ex.Shopping! });
      cardSpend += amount;
    }
    if (rnd() < 0.35) post({ type: 'expense', date: day(between(5, 25)), description: 'Clinic visit — Helix Health', amount: R(between(600, 3800)), accountId: meridian.id, categoryId: ex.Health! });
    if (m === 2 || m === 9) post({ type: 'expense', date: day(14), description: 'Course — Aurelia Open Academy', amount: R(4_999), accountId: meridian.id, categoryId: ex.Education! });
    if (rnd() < 0.3) post({ type: 'expense', date: day(between(5, 25)), description: 'Gift — Paper Lantern Co.', amount: R(between(800, 3500)), accountId: upi.id, categoryId: ex['Gifts & Giving']! });
    if (i === 7) {
      // a one-off trip — shows up as an unusual spike in analysis
      post({ type: 'expense', date: day(18), description: 'Flights — Aurora Air', amount: R(28_400), accountId: card.id, categoryId: ex.Travel! });
      post({ type: 'expense', date: day(19), description: 'Stay — Cloudline Ryokan', amount: R(19_750), accountId: card.id, categoryId: ex.Travel! });
      cardSpend += R(48_150);
    }
    // transfers (never income or expense)
    post({ type: 'transfer', date: day(5), description: 'Monthly SIP → Index Fund', amount: R(15_000), fromAccountId: meridian.id, toAccountId: fund.id });
    post({ type: 'transfer', date: day(4), description: 'Save → Aurum Savings', amount: R(20_000), fromAccountId: meridian.id, toAccountId: aurum.id });
    post({ type: 'transfer', date: day(7), description: 'ATM withdrawal', amount: R(1_000), fromAccountId: meridian.id, toAccountId: cash.id });
    post({ type: 'transfer', date: day(2), description: 'Top up Comet Wallet', amount: R(between(11, 14) * 1000), fromAccountId: meridian.id, toAccountId: upi.id });
    if (cardSpendPrev > 0) {
      post({ type: 'transfer', date: day(11), description: 'Nimbus card bill payment', amount: cardSpendPrev, fromAccountId: meridian.id, toAccountId: card.id });
    }
    // cash spend
    for (let k = 0; k < 3; k++) {
      post({ type: 'expense', date: day(between(8, dim)), description: pick(['Street chai', 'Flower stall', 'Corner bakery', 'Night market']), amount: R(between(40, 450)), accountId: cash.id, categoryId: ex.Dining! });
    }
    // loan EMI with exact interest split (9% APR)
    const interest = mulRatio(loanBalance, 900, 12 * 10_000);
    const emi = R(14_500);
    if (day(20) <= today) {
      post({ type: 'repayment', date: day(20), description: 'Education loan EMI', amount: emi, interest, liabilityId: loan.id, accountId: meridian.id, interestCategoryId: ex['Loan Interest']! });
      loanBalance -= emi - interest;
    }
    cardSpendPrev = cardSpend;
  }

  // a corrected mistake, to demonstrate reversals
  const oops = post({ type: 'expense', date: addDays(today, -6) >= start ? addDays(today, -6) : today, description: 'Double-charged — Prism Electronics', amount: R(5_499), accountId: card.id, categoryId: ex.Shopping! });
  if (oops) space.reverse(oops.entry.id, { date: oops.entry.date, reason: 'Merchant charged twice; refund recorded as reversal', actor: 'showcase' });

  // budgets for the last few months (rollover on groceries)
  for (const mo of [addMonthsToMonth(currentMonth, -2)]) {
    setBudget(space, { categoryId: ex.Groceries!, month: mo, amount: R(16_000), rollover: true }, 'showcase');
    setBudget(space, { categoryId: ex.Dining!, month: mo, amount: R(9_000) }, 'showcase');
    setBudget(space, { categoryId: ex.Transport!, month: mo, amount: R(5_000) }, 'showcase');
    setBudget(space, { categoryId: ex.Shopping!, month: mo, amount: R(9_000) }, 'showcase');
    setBudget(space, { categoryId: ex.Subscriptions!, month: mo, amount: R(1_200) }, 'showcase');
    setBudget(space, { categoryId: ex.Utilities!, month: mo, amount: R(5_500) }, 'showcase');
    setBudget(space, { categoryId: ex.Rent!, month: mo, amount: R(32_000) }, 'showcase');
  }

  // savings goals = earmarks against Aurum Savings
  const deadline = (months: number) => `${addMonthsToMonth(currentMonth, months)}-28`;
  const goals: [string, number, number, string | null][] = [
    ['Emergency Fund', 600_000, 320_000, null],
    ['Kyoto in Spring', 180_000, 72_000, deadline(5)],
    ['Studio Laptop', 160_000, 128_000, deadline(2)],
    ['Home Down Payment', 2_500_000, 60_000, deadline(48)],
  ];
  for (const [name, target, allocated, dl] of goals) {
    const g = createGoal(space, { name, target: R(target), deadline: dl, accountId: aurum.id }, 'showcase');
    const parts = [0.55, 0.3, 0.15];
    let given = 0;
    parts.forEach((p, idx) => {
      const amt = idx === parts.length - 1 ? R(allocated) - given : Math.round(R(allocated) * p);
      given += amt;
      moveGoal(space, g.id, { amount: amt, date: addDays(today, -(40 - idx * 15)), note: 'Synthetic earmark' }, 'showcase');
    });
  }

  // recurring templates — history above was posted directly; templates start next occurrence
  const nextMonth = addMonthsToMonth(currentMonth, 1);
  const anchor = (d: number) => {
    const thisMonth = fmtDate(parseDate(today).y, parseDate(today).m, d);
    return thisMonth > today ? thisMonth : `${nextMonth}-${String(d).padStart(2, '0')}`;
  };
  createRecurring(space, { name: 'Salary — Orbital Labs (fictional)', opType: 'income', amount: R(153_360), accountId: meridian.id, counterId: inc.Salary!, frequency: 'monthly', anchorDate: anchor(1), timezone: 'Asia/Kolkata' }, 'showcase');
  createRecurring(space, { name: 'Rent — Skyline Residences', opType: 'expense', amount: R(32_000), accountId: meridian.id, counterId: ex.Rent!, frequency: 'monthly', anchorDate: anchor(3), timezone: 'Asia/Kolkata' }, 'showcase');
  createRecurring(space, { name: 'Monthly SIP → Index Fund', opType: 'transfer', amount: R(15_000), accountId: meridian.id, counterId: fund.id, frequency: 'monthly', anchorDate: anchor(5), timezone: 'Asia/Kolkata' }, 'showcase');
  createRecurring(space, { name: 'Streaming — Lumina+', opType: 'expense', amount: R(649), accountId: card.id, counterId: ex.Subscriptions!, frequency: 'monthly', anchorDate: anchor(6), timezone: 'Asia/Kolkata' }, 'showcase');
  createRecurring(space, { name: 'Fibre internet — Photon Net', opType: 'expense', amount: R(999), accountId: meridian.id, counterId: ex.Utilities!, frequency: 'monthly', anchorDate: anchor(12), timezone: 'Asia/Kolkata' }, 'showcase');
  createRecurring(space, { name: 'Annual domain renewal', opType: 'expense', amount: R(1_250), accountId: card.id, counterId: ex.Subscriptions!, frequency: 'yearly', anchorDate: addDays(today, 9), timezone: 'Asia/Kolkata' }, 'showcase');
  // one weekly item already due today → appears in the "due" list without auto-posting
  const weekly = createRecurring(space, { name: 'Weekly groceries allowance', opType: 'transfer', amount: R(3_000), accountId: meridian.id, counterId: upi.id, frequency: 'weekly', anchorDate: addDays(today, -14), timezone: 'Asia/Kolkata' }, 'showcase');
  settleOccurrence(space, weekly.id, addDays(today, -14), 'post', 'showcase');

  // a few final, non-quiet postings so recent courier history looks alive
  const finale: Operation[] = [
    { type: 'expense', date: today, description: 'Café Parallax', amount: R(640), accountId: card.id, categoryId: ex.Dining! },
    { type: 'expense', date: today, description: 'Orbit Transit', amount: R(120), accountId: upi.id, categoryId: ex.Transport! },
    { type: 'income', date: today, description: 'Refund — Atlas Outfitters', amount: R(1_299), accountId: meridian.id, categoryId: inc.Refunds! },
  ];
  for (const op of finale) space.postOperation(op, { source: 'showcase', actor: 'showcase' });
  // manual portfolio (off-ledger tracker) — fictional instruments, manually entered prices
  const holdings: [string, string, string, string, string, number[]][] = [
    ['Aurelia 50 Index Fund (synthetic)', 'AUR50', 'mutual_fund', '842.315', '142.20', [142.2, 139.8, 146.1, 151.3, 149.0, 155.6, 158.9, 154.2, 161.7, 166.4, 163.9, 169.35]],
    ['Global Horizons ETF (synthetic)', 'GHZN', 'etf', '120', '612.50', [612.5, 598.1, 630.4, 644.0, 659.8, 641.2, 668.7, 690.1, 702.6, 688.4, 715.2, 731.85]],
    ['Sovereign Gold Units (synthetic)', 'SGLD', 'gold', '14.5', '6120.00', [6120, 6185, 6240, 6310, 6290, 6402, 6455, 6520, 6610, 6588, 6702, 6815]],
    ['Treasury Bond Ladder (synthetic)', 'TBL27', 'bond', '35', '1003.40', [1003.4, 1004.1, 1005.0, 1005.6, 1006.3, 1007.1, 1007.6, 1008.4, 1009.0, 1009.9, 1010.4, 1011.2]],
    ['Nimbus Robotics (synthetic)', 'NMBR', 'equity', '40', '880.00', [880, 845, 812, 790, 805, 776, 760, 742, 768, 731, 719, 704.5]],
  ];
  for (const [name, symbol, cls, qty, buyPrice, prices] of holdings) {
    const h = createHolding(space, { name, symbol, assetClass: cls }, 'showcase');
    recordTrade(space, h.id, { date: `${addMonthsToMonth(currentMonth, -11)}-06`, side: 'buy', quantity: qty, unitPrice: buyPrice, fees: R(120) }, 'showcase');
    prices.forEach((p, i) => {
      const d = `${addMonthsToMonth(currentMonth, -11 + i)}-25`;
      recordPrice(space, h.id, { date: d > today ? today : d, unitPrice: p.toFixed(2) }, 'showcase');
    });
  }
  const nimbus = space.db.prepare("SELECT id FROM holdings WHERE symbol = 'NMBR'").get() as { id: string };
  recordTrade(space, nimbus.id, { date: `${addMonthsToMonth(currentMonth, -3)}-12`, side: 'sell', quantity: '10', unitPrice: '768.00', fees: R(40) }, 'showcase');

  // saved what-if scenarios (hypothetical — never touch the ledger)
  createScenario(space, { name: 'Rent rises 15% from month 4', months: 12, expenseChanges: [{ categoryId: ex.Rent!, changeBp: 1500, fromMonthOffset: 3 }] }, 'showcase');
  createScenario(space, { name: 'Three-month sabbatical', months: 12, recurringChanges: [{ label: 'No salary during sabbatical', monthlyAmount: -R(153_360), fromMonthOffset: 2, toMonthOffset: 4 }] }, 'showcase');
  createScenario(
    space,
    { name: 'Aggressive loan payoff', months: 24, debtPlans: [{ liabilityId: loan.id, label: 'Education Loan', balance: loanBalance, aprBp: 900, monthlyPayment: R(30_000) }] },
    'showcase',
  );
  space.audit('showcase', 'showcase.seeded', 'space', null, { persona: SHOWCASE_PERSONA, today });
}
