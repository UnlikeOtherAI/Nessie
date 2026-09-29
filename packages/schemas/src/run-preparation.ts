import { z } from 'zod'
import { ChannelDecisionChoiceSchema } from './channel-decision-snapshot.js'

/**
 * What run preparation decided before a run's first model call
 * (docs/standards/run-preparation.md): where its conversation context came
 * from, the skill it follows, the tool seed with each id's source and every
 * drop, and what Jev was asked. One record per run, in `run_preparations`.
 */

/** Where a seeded operation came from, in precedence order. */
export const PreloadSourceSchema = z.enum([
  'catalog', 'sticky', 'skill', 'history', 'deep-crm', 'prepared', 'parent', 'jev',
])
export type PreloadSource = z.infer<typeof PreloadSourceSchema>

/** Why an id a source asked for was not seeded. */
export const PreloadDropReasonSchema = z.enum(['budget', 'unknown', 'disclosure'])
export type PreloadDropReason = z.infer<typeof PreloadDropReasonSchema>

export const PreloadReceiptSchema = z.object({
  /** The seeded ids, in admission order. */
  seeded: z.array(z.string()),
  bySource: z.record(PreloadSourceSchema, z.array(z.string())),
  dropped: z.array(z.object({ id: z.string(), source: PreloadSourceSchema, reason: PreloadDropReasonSchema })),
  /** Ids the sticky set held that the conversation boundary let go. */
  shrunk: z.array(z.string()),
  /** The catalog revision the seed was made against. */
  revision: z.string(),
  /** The capabilities the seeded operations belong to, labelled at seed time for the quiet line. */
  capabilities: z.array(z.object({ id: z.string(), label: z.string() })),
})
export type PreloadReceipt = z.infer<typeof PreloadReceiptSchema>

export const RunPreparationSchema = z.object({
  context: z.discriminatedUnion('source', [
    z.object({
      source: z.literal('checkpoint'),
      generation: z.number().int().nonnegative(),
      cutMessageId: z.string(),
      leftOut: z.number().int().nonnegative(),
      shortened: z.number().int().nonnegative(),
    }),
    /** The bounded raw window; `leftOut` once the window is token-bounded. */
    z.object({ source: z.literal('raw'), leftOut: z.number().int().nonnegative().optional() }),
    z.object({ source: z.literal('resume') }),
  ]),
  tokenRatio: z.object({ value: z.number().positive(), model: z.string() }).nullable(),
  skill: z.object({
    skillId: z.string(),
    revision: z.number().int().nonnegative(),
    source: z.enum(['jev', 'one_on_one', 'model']),
    probability: z.number().min(0).max(1).optional(),
  }).nullable(),
  tools: PreloadReceiptSchema,
  jev: z.object({
    /** `skipped`: preparation asked nothing — the flag, a resume, or a run kind that spends no request. */
    outcome: z.enum(['answered', 'folded', 'unavailable', 'skipped']),
    reason: z.string().optional(),
    ms: z.number().int().nonnegative(),
    choices: z.array(ChannelDecisionChoiceSchema),
  }),
})
export type RunPreparation = z.infer<typeof RunPreparationSchema>
