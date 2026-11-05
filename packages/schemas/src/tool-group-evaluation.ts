import { z } from 'zod'
import { PaginationParamsSchema } from '@nessie/executor-protocol/api'
import { RunCreditBudgetIntentSchema } from './jobs.js'

/** Selectors only. Prompts, schemas, endpoints and credentials are server-owned. */
export const ToolGroupModelPresetSchema = z.enum([
  'deepseek-flash', 'qwen3.8-27b', 'anthropic/claude-haiku-5.5',
])
export const ToolGroupEvaluationSelectorSchema = z.object({
  bankHash: z.string().regex(/^[a-f0-9]{64}$/),
  caseId: z.string().min(1).max(100),
  variantId: z.string().min(1).max(100),
  modelPreset: ToolGroupModelPresetSchema,
  repeat: z.union([z.literal(1), z.literal(2)]),
  trialId: z.string().uuid(),
}).strict()
export type ToolGroupEvaluationSelector = z.infer<typeof ToolGroupEvaluationSelectorSchema>

export const ToolGroupEvaluationTrialParamsSchema = z.object({ trialId: z.string().uuid() }).strict()
export const ToolGroupEvaluationRecordSchema = z.object({
  selector: ToolGroupEvaluationSelectorSchema,
  state: z.enum(['running_or_unknown', 'completed', 'failed', 'unknown']),
  sourceRevision: z.string().nullable(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  journal: z.array(z.unknown()),
  result: z.unknown().nullable(),
  failureCode: z.string().nullable(),
  meteringStatus: z.enum(['not_recorded', 'recorded', 'unknown']),
  invocationIds: z.array(z.string()),
  usageEventIds: z.array(z.string().uuid()),
})
export type ToolGroupEvaluationRecord = z.infer<typeof ToolGroupEvaluationRecordSchema>

export const ToolGroupEvaluationSuiteIdSchema = z.enum(['core-v1', 'heldout-v1'])
export const ToolGroupEvaluationLineageSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('initial') }).strict(),
  z.object({ kind: z.literal('legacy-bank'), bankHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  z.object({ kind: z.literal('campaign'), campaignId: z.string().uuid() }).strict(),
])
export const ToolGroupEvaluationCampaignCreateSchema = z.object({
  suiteId: ToolGroupEvaluationSuiteIdSchema,
  trialIds: z.array(z.string().uuid()).min(1).max(936).refine(ids => new Set(ids).size === ids.length,
    'Each planned trial must appear once.'),
  lineage: ToolGroupEvaluationLineageSchema,
  creditBudgetIntent: RunCreditBudgetIntentSchema,
}).strict()
export const ToolGroupEvaluationCampaignPrepareSchema = z.object({}).strict()
export const ToolGroupEvaluationCampaignFundingSchema = z.object({
  state: z.enum(['held', 'preparing', 'ready', 'unknown']),
  policyId: z.string().min(1).max(256).nullable(), policyVersion: z.number().int().positive().nullable(),
  failureCode: z.string().max(100).nullable(),
}).strict()
export const ToolGroupEvaluationCampaignParamsSchema = z.object({ campaignId: z.string().uuid() }).strict()
export const ToolGroupEvaluationCampaignTrialSchema = z.object({ trialId: z.string().uuid() }).strict()
export const ToolGroupEvaluationCampaignTrialParamsSchema = ToolGroupEvaluationCampaignParamsSchema.extend({
  trialId: z.string().uuid(),
}).strict()
export const ToolGroupEvaluationSuiteSchema = z.object({
  suiteId: ToolGroupEvaluationSuiteIdSchema,
  bankHash: z.string().regex(/^[a-f0-9]{64}$/),
  caseBankHash: z.string().regex(/^[a-f0-9]{64}$/),
  catalogueHash: z.string().regex(/^[a-f0-9]{64}$/),
  rubricVersion: z.string().min(1).max(100),
  rubricHash: z.string().regex(/^[a-f0-9]{64}$/),
  protocol: z.string().min(1),
  settings: z.object({ maxTurns: z.literal(8), maxOutputTokens: z.literal(2048),
    maxTotalOutputTokens: z.literal(16384), reasoningEffort: z.literal('medium'),
    repeats: z.union([z.literal(1), z.literal(2)]) }).strict(),
  models: z.record(z.object({ provider: z.string(), serviceId: z.string(), modelName: z.string() }).strict()),
  trials: z.array(ToolGroupEvaluationSelectorSchema).min(1).max(936),
}).strict()
export const ToolGroupEvaluationCampaignSchema = ToolGroupEvaluationSuiteSchema.omit({ trials: true }).extend({
  campaignId: z.string().uuid(),
  lineage: ToolGroupEvaluationLineageSchema,
  sourceRevision: z.string().nullable(),
  plannedSelectors: z.array(ToolGroupEvaluationSelectorSchema).min(1).max(936),
  createdAt: z.string().datetime(),
  creditBudgetIntent: RunCreditBudgetIntentSchema.nullable(),
  funding: ToolGroupEvaluationCampaignFundingSchema,
}).strict()
export const ToolGroupEvaluationAttemptSchema = ToolGroupEvaluationRecordSchema.extend({
  campaignId: z.string().uuid(), attemptId: z.string().uuid(),
}).strict()
export const ToolGroupEvaluationCampaignListQuerySchema = PaginationParamsSchema.extend({
  cursor: z.string().min(1).max(200).optional(),
}).strict()
export const ToolGroupEvaluationCampaignSummarySchema = z.object({
  campaignId: z.string().uuid(), suiteId: ToolGroupEvaluationSuiteIdSchema,
  bankHash: z.string().regex(/^[a-f0-9]{64}$/), lineage: ToolGroupEvaluationLineageSchema,
  sourceRevision: z.string().nullable(), plannedTrialCount: z.number().int().min(1).max(936),
  createdAt: z.string().datetime(),
  funding: ToolGroupEvaluationCampaignFundingSchema,
}).strict()
export const ToolGroupEvaluationReconcileBodySchema = z.object({
  invocationId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
}).strict()
export const ToolGroupEvaluationReconciliationSchema = z.object({
  id: z.string().uuid(), evidenceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  resolution: z.enum(['unknown', 'settled']), observedAt: z.string().datetime(), appended: z.boolean(),
}).strict()
export type ToolGroupEvaluationReconciliation = z.infer<typeof ToolGroupEvaluationReconciliationSchema>
export type ToolGroupEvaluationSuiteId = z.infer<typeof ToolGroupEvaluationSuiteIdSchema>
export type ToolGroupEvaluationLineage = z.infer<typeof ToolGroupEvaluationLineageSchema>
export type ToolGroupEvaluationCampaignCreate = z.infer<typeof ToolGroupEvaluationCampaignCreateSchema>
export type ToolGroupEvaluationSuite = z.infer<typeof ToolGroupEvaluationSuiteSchema>
export type ToolGroupEvaluationCampaign = z.infer<typeof ToolGroupEvaluationCampaignSchema>
export type ToolGroupEvaluationAttempt = z.infer<typeof ToolGroupEvaluationAttemptSchema>
export type ToolGroupEvaluationCampaignListQuery = z.infer<typeof ToolGroupEvaluationCampaignListQuerySchema>
export type ToolGroupEvaluationCampaignSummary = z.infer<typeof ToolGroupEvaluationCampaignSummarySchema>

export const TOOL_GROUP_EVALUATION_SELECTOR_JSON_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    bankHash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    caseId: { type: 'string', minLength: 1, maxLength: 100 },
    variantId: { type: 'string', minLength: 1, maxLength: 100 },
    modelPreset: { type: 'string', enum: ToolGroupModelPresetSchema.options },
    repeat: { type: 'integer', enum: [1, 2] },
    trialId: { type: 'string', format: 'uuid' },
  },
  required: ['bankHash', 'caseId', 'variantId', 'modelPreset', 'repeat', 'trialId'],
} as const
