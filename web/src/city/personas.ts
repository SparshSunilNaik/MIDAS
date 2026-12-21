/**
 * Decorative personalities for the city's agents. Names and roles are fictional flavour only —
 * every financial fact shown next to a courier comes from a persisted domain event.
 */
import type { AgentKind } from '../../../src/core/city.ts';
import type { CitizenKind } from './sprites.ts';

export interface Persona {
  name: string;
  role: string;
  duty: string;
}

export const PERSONA: Record<AgentKind, Persona> = {
  courier: { name: 'Oro', role: 'Gold courier', duty: 'Carries recorded income, spending, refunds and transfers between districts.' },
  archivist: { name: 'Bram', role: 'Blue archivist', duty: 'Files reversals, opening balances, decisions and sealed backups in the Ledger Archive.' },
  gardener: { name: 'Fern', role: 'Green gardener', duty: 'Tends the Savings Garden: earmarks, releases and completed goals.' },
  analyst: { name: 'Vela', role: 'Violet analyst', duty: 'Carries what-if scenarios to the Forecast Spire. Projections, never records.' },
  inspector: { name: 'Ash', role: 'Amber inspector', duty: 'Brings budget alerts, import results and reconciliation checks.' },
  researcher: { name: 'Quill', role: 'Silver researcher', duty: 'Delivers AI Council reports and proposals that wait for your approval.' },
};

export const CITIZEN: Record<CitizenKind, Persona> = {
  citizen1: { name: 'Pell', role: 'Resident', duty: 'An ambient resident of Aurelia. Decorative — not a financial event.' },
  citizen2: { name: 'Mara', role: 'Market vendor', duty: 'Keeps a stall at the Expense Market. Decorative — not a financial event.' },
  citizen3: { name: 'Tobin', role: 'Retired lamplighter', duty: 'Likes the waterfront at night. Decorative — not a financial event.' },
};
