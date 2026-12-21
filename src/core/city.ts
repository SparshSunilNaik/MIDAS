/**
 * Pure mapping from authoritative domain events to city courier journeys.
 * The renderer consumes these routes; it never decides what happened financially.
 */
import type { AccountType } from './ledger.ts';

export const DISTRICTS = [
  'treasury',
  'income',
  'expenses',
  'savings',
  'investments',
  'debt',
  'archive',
  'forecast',
  'council',
] as const;
export type District = (typeof DISTRICTS)[number];

export const DISTRICT_LABEL: Record<District, string> = {
  treasury: 'Treasury',
  income: 'Income Tower',
  expenses: 'Expense Market',
  savings: 'Savings Garden',
  investments: 'Investment Observatory',
  debt: 'Debt Office',
  archive: 'Ledger Archive',
  forecast: 'Forecast Spire',
  council: 'AI Council',
};

export const AGENTS = ['courier', 'archivist', 'gardener', 'analyst', 'inspector', 'researcher'] as const;
export type AgentKind = (typeof AGENTS)[number];

export const AGENT_LABEL: Record<AgentKind, string> = {
  courier: 'Gold courier',
  archivist: 'Blue archivist',
  gardener: 'Green gardener',
  analyst: 'Violet analyst',
  inspector: 'Amber inspector',
  researcher: 'Silver researcher',
};

export interface AccountRef {
  id: string;
  name: string;
  type: AccountType;
  subtype: string;
}

export function districtForAccount(a: Pick<AccountRef, 'type' | 'subtype'>): District {
  switch (a.type) {
    case 'asset':
      return a.subtype === 'investment' ? 'investments' : 'treasury';
    case 'liability':
      return 'debt';
    case 'equity':
      return 'archive';
    case 'income':
      return 'income';
    case 'expense':
      return 'expenses';
  }
}

export const EVENT_TYPES = [
  'entry.posted',
  'entry.reversed',
  'goal.contributed',
  'goal.withdrawn',
  'goal.completed',
  'budget.alert',
  'recurring.posted',
  'import.committed',
  'import.rolled_back',
  'ai.report',
  'ai.proposal',
  'proposal.decided',
  'scenario.run',
  'reconcile.updated',
  'space.restored',
  'backup.created',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface DomainEvent {
  seq: number;
  id: string;
  at: string;
  type: EventType;
  entryId: string | null;
  payload: EventPayload;
}

export interface EventPayload {
  kind?: string;
  amount?: number;
  currency?: string;
  description?: string;
  date?: string;
  from?: AccountRef | null;
  to?: AccountRef | null;
  goalId?: string;
  goalName?: string;
  categoryId?: string;
  categoryName?: string;
  level?: 'warning' | 'over';
  ratioBp?: number;
  batchId?: string;
  count?: number;
  reportId?: string;
  provider?: string;
  proposalId?: string;
  status?: string;
  note?: string;
  [k: string]: unknown;
}

export type Celebration = 'sparkle' | 'bloom' | 'flag' | 'document' | 'orbit' | 'check' | 'crates' | 'vault' | 'alert' | 'none';

export interface Journey {
  agent: AgentKind;
  from: District;
  to: District;
  parcel: 'gold' | 'blue' | 'green' | 'violet' | 'amber' | 'silver' | 'coral';
  label: string;
  /** Arrival effect. Always derived from the persisted event type — never decorative guesswork. */
  celebrate?: Celebration;
}

/** Decide which agent travels where for a persisted domain event. Null → no journey. */
export function journeyForEvent(e: Pick<DomainEvent, 'type' | 'payload'>): Journey | null {
  const p = e.payload;
  const fromD = p.from ? districtForAccount(p.from) : null;
  const toD = p.to ? districtForAccount(p.to) : null;
  switch (e.type) {
    case 'entry.posted':
    case 'recurring.posted': {
      if (!fromD || !toD) return null;
      const label =
        p.kind === 'income'
          ? 'Income delivered'
          : p.kind === 'expense'
            ? 'Expense recorded'
            : p.kind === 'transfer'
              ? 'Transfer recorded'
              : p.kind === 'repayment'
                ? 'Repayment recorded'
                : p.kind === 'refund'
                  ? 'Refund recorded'
                  : p.kind === 'borrow'
                  ? 'Borrowing recorded'
                  : p.kind === 'opening'
                    ? 'Opening balance filed'
                    : 'Entry posted';
      const parcel = p.kind === 'expense' ? 'coral' : p.kind === 'opening' ? 'blue' : p.kind === 'refund' ? 'green' : 'gold';
      const agent = p.kind === 'opening' ? 'archivist' : 'courier';
      // An opening balance is filed from the archive (equity) to the account's building.
      if (fromD === toD) return { agent, from: 'archive', to: toD, parcel, label, celebrate: 'sparkle' };
      return { agent, from: fromD, to: toD, parcel, label, celebrate: 'sparkle' };
    }
    case 'entry.reversed':
      return { agent: 'archivist', from: 'archive', to: toD ?? fromD ?? 'treasury', parcel: 'blue', label: 'Reversal filed', celebrate: 'check' };
    case 'goal.contributed':
      return {
        agent: 'gardener',
        from: 'treasury',
        to: 'savings',
        parcel: 'green',
        label: p.stageFrom && p.stageTo && p.stageFrom !== p.stageTo ? `Garden grew: ${String(p.stageTo)}` : 'Savings earmarked',
        celebrate: p.stageFrom && p.stageTo && p.stageFrom !== p.stageTo ? 'bloom' : 'sparkle',
      };
    case 'goal.withdrawn':
      return { agent: 'gardener', from: 'savings', to: 'treasury', parcel: 'green', label: 'Earmark released', celebrate: 'none' };
    case 'goal.completed':
      return { agent: 'gardener', from: 'treasury', to: 'savings', parcel: 'gold', label: 'Goal completed', celebrate: 'flag' };
    case 'budget.alert':
      return { agent: 'inspector', from: 'archive', to: 'expenses', parcel: 'amber', label: 'Budget alert', celebrate: 'alert' };
    case 'import.committed':
      return { agent: 'inspector', from: 'treasury', to: 'archive', parcel: 'amber', label: 'Import filed', celebrate: 'crates' };
    case 'import.rolled_back':
      return { agent: 'archivist', from: 'archive', to: 'treasury', parcel: 'blue', label: 'Import rolled back', celebrate: 'none' };
    case 'ai.report':
      return { agent: 'researcher', from: 'archive', to: 'council', parcel: 'silver', label: 'Report delivered', celebrate: p.status === 'completed' || p.status === undefined ? 'document' : 'alert' };
    case 'ai.proposal':
      return { agent: 'researcher', from: 'council', to: 'archive', parcel: 'silver', label: 'Proposal awaiting approval', celebrate: 'none' };
    case 'proposal.decided':
      return { agent: 'archivist', from: 'council', to: 'archive', parcel: 'blue', label: 'Proposal decided', celebrate: 'check' };
    case 'scenario.run':
      return { agent: 'analyst', from: 'archive', to: 'forecast', parcel: 'violet', label: 'Scenario computed', celebrate: 'orbit' };
    case 'reconcile.updated':
      return { agent: 'inspector', from: 'archive', to: 'treasury', parcel: 'amber', label: p.status === 'reconciled' ? 'Reconciled' : 'Reconciliation updated', celebrate: p.status === 'reconciled' ? 'check' : 'none' };
    case 'backup.created':
      return { agent: 'archivist', from: 'archive', to: 'treasury', parcel: 'blue', label: 'Backup sealed', celebrate: 'vault' };
    case 'space.restored':
      return null;
  }
}
