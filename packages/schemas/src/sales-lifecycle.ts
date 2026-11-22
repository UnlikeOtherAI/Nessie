import { z } from 'zod'

export const SALES_MARKS = ['uncontacted', 'cold', 'prospect', 'client', 'rejected', 'cancelled', 'other'] as const
const StageKey = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
export const SalesStageSchema = z.object({
  key: StageKey, mark: z.enum(SALES_MARKS),
  color: z.string().regex(/^#[0-9a-f]{6}$/i), label: z.string().trim().min(1).max(80),
  instruction: z.string().trim().min(1).max(800),
}).strict()
export type SalesStage = z.infer<typeof SalesStageSchema>
export const DEFAULT_SALES_STAGES: SalesStage[] = [
  { key: 'uncontacted', mark: 'uncontacted', color: '#88929e', label: 'Uncontacted',
    instruction: 'First outreach has not been accepted and no conversation has begun. Research and drafts do not count as contact.' },
  { key: 'cold', mark: 'cold', color: '#54a9ed', label: 'Contacted · Cold',
    instruction: 'Contact has been made. There is no meaningful evidence of interest. A routine acknowledgement alone is insufficient.' },
  { key: 'prospect', mark: 'prospect', color: '#eb9742', label: 'Prospect',
    instruction: 'The person expressed interest, asked for details or agreed to a next step.' },
  { key: 'client', mark: 'client', color: '#54b87a', label: 'Client',
    instruction: 'A purchase, agreement or other reliable evidence establishes an active client relationship.' },
  { key: 'rejected', mark: 'rejected', color: '#d57578', label: 'Rejected',
    instruction: 'The person explicitly declined this outreach or asked for contact to stop.' },
  { key: 'cancelled', mark: 'cancelled', color: '#a48acc', label: 'Cancelled',
    instruction: 'A previously agreed sale, service or engagement was called off.' },
  { key: 'other', mark: 'other', color: '#829b9e', label: 'Other',
    instruction: 'The relationship clearly falls outside the other stages. Uncertainty alone is insufficient.' },
]
export const SalesStageListSchema = z.array(SalesStageSchema).max(40).superRefine((stages, ctx) => {
  const keys = new Set(stages.map(stage => stage.key))
  if (keys.size !== stages.length) ctx.addIssue({ code: 'custom', message: 'Each stage needs a unique ID' })
  if (!keys.has('cold') || !keys.has('uncontacted')) {
    ctx.addIssue({ code: 'custom', message: 'Keep both contact baseline stages' })
  }
  if (new TextEncoder().encode(JSON.stringify(stages)).length > 13_000) {
    ctx.addIssue({ code: 'custom', message: 'The lifecycle rules exceed the 13,000-byte limit' })
  }
})
const RulesVersion = z.number().int().nonnegative().max(2_147_483_647)
export const SalesRulesUpdateSchema = z.object({
  version: RulesVersion,
  stages: SalesStageListSchema,
  replacements: z.record(StageKey, StageKey).optional(),
}).strict()
export const SalesStageCorrectionSchema = z.object({
  streamId: z.string().uuid(),
  stage: StageKey,
  expectedGeneration: z.number().int().positive().max(2_147_483_646),
}).strict()
export type SalesStageCorrection = z.infer<typeof SalesStageCorrectionSchema>
export const EditableSalesStageSchema = z.object({
  streamId: z.string().uuid(), stage: StageKey.nullable(),
  generation: z.number().int().positive(), stages: SalesStageListSchema,
}).strict().nullable()
export type SalesRulesUpdate = z.infer<typeof SalesRulesUpdateSchema>
export const SalesRulesSchema = z.object({
  stages: SalesStageListSchema,
  version: RulesVersion,
  canManage: z.boolean(),
  retired: z.record(StageKey, StageKey.nullable()).optional(),
}).strict()
export const SalesStageCountSchema = SalesStageSchema.extend({ count: z.number().int().positive() })
