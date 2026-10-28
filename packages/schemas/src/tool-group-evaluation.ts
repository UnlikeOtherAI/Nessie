import { z } from 'zod'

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
