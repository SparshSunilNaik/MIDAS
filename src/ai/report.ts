/**
 * Structured report format shared by the deterministic MIDAS Analyst and model-backed
 * controllers (Ollama). Reports are advisory text; they never change the ledger.
 */
import { z } from 'zod';

export const DISCLAIMER =
  'Educational analysis of your own recorded data — not financial, tax or investment advice. ' +
  'Figures come from MIDAS deterministic calculations; projections are not guarantees.';

export const EvidenceSchema = z.object({
  tool: z.string().trim().min(1).max(60),
  detail: z.string().trim().max(400),
});

export const FindingSchema = z.object({
  claim: z.string().trim().min(1).max(600),
  evidence: z.array(EvidenceSchema).max(8).default([]),
  severity: z.enum(['info', 'notice', 'warning']).default('info'),
});

/** Inputs for proposals a report may suggest. They become *pending* proposals only after validation. */
export const ProposalInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('post_entry'),
    operation: z.record(z.string(), z.unknown()),
    rationale: z.string().trim().max(600).optional(),
  }),
  z.object({
    kind: z.literal('recategorize'),
    entryId: z.string().trim().min(3).max(64),
    newCategoryId: z.string().trim().min(3).max(64),
    rationale: z.string().trim().max(600).optional(),
  }),
  z.object({
    kind: z.literal('budget'),
    categoryId: z.string().trim().min(3).max(64),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    amount: z.string().trim().min(1).max(32),
    rollover: z.boolean().default(false),
    rationale: z.string().trim().max(600).optional(),
  }),
]);
export type ProposalInput = z.infer<typeof ProposalInputSchema>;

export const ReportSchema = z.object({
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().min(1).max(2000),
  findings: z.array(FindingSchema).max(12).default([]),
  insufficientEvidence: z.string().trim().max(600).nullable().default(null),
  suggestions: z.array(z.string().trim().max(400)).max(10).default([]),
  proposals: z.array(ProposalInputSchema).max(5).default([]),
  disclaimer: z.string().max(400).default(DISCLAIMER),
});
export type Report = z.infer<typeof ReportSchema>;

/**
 * The shape requested from local models. Deliberately flat and small: models may only suggest
 * budget changes or re-categorisations — never new transactions — and the disclaimer is always
 * overwritten by MIDAS.
 */
export const ModelReportSchema = z.object({
  title: z.string().max(200),
  summary: z.string().max(2000),
  findings: z
    .array(
      z.object({
        claim: z.string().max(600),
        evidence: z.array(z.object({ tool: z.string().max(60), detail: z.string().max(400) })).max(8),
        severity: z.enum(['info', 'notice', 'warning']),
      }),
    )
    .max(12),
  insufficientEvidence: z.string().max(600).nullable(),
  suggestions: z.array(z.string().max(400)).max(10),
  proposals: z
    .array(
      z.object({
        kind: z.enum(['budget', 'recategorize']),
        categoryId: z.string().max(64).optional(),
        month: z.string().max(7).optional(),
        amount: z.string().max(32).optional(),
        rollover: z.boolean().optional(),
        entryId: z.string().max(64).optional(),
        newCategoryId: z.string().max(64).optional(),
        rationale: z.string().max(600).optional(),
      }),
    )
    .max(5),
});
export type ModelReport = z.infer<typeof ModelReportSchema>;

export function modelReportJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(ModelReportSchema) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

export const ANALYST_TASKS = [
  'cashflow_explain',
  'category_summary',
  'unusual_patterns',
  'budget_review',
  'goal_check',
  'monthly_report',
  'explain_entry',
  'scenario_compare',
  'question',
] as const;
export type AnalystTask = (typeof ANALYST_TASKS)[number];

export const TASK_LABEL: Record<AnalystTask, string> = {
  cashflow_explain: 'Explain cash-flow changes',
  category_summary: 'Summarise category spending',
  unusual_patterns: 'Identify unusual transactions',
  budget_review: 'Review budgets',
  goal_check: 'Check savings goals',
  monthly_report: 'Monthly report',
  explain_entry: 'Explain a journal entry',
  scenario_compare: 'Compare scenarios',
  question: 'Answer a question',
};

export const TaskParamsSchema = z
  .object({
    entryId: z.string().max(64).optional(),
    question: z.string().max(500).optional(),
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    specs: z.array(z.record(z.string(), z.unknown())).max(4).optional(),
  })
  .default({});
export type TaskParams = z.infer<typeof TaskParamsSchema>;
