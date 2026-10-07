import { z } from 'zod'

/** Independent upstream execution facts, never a sequence inferred from elapsed time. */
export const DeepWaterResearchStageSchema = z.object({
  id: z.enum(['setup', 'search', 'research', 'summary', 'final_report']),
  state: z.enum(['pending', 'active', 'completed', 'failed', 'stopped', 'skipped']),
}).strict()
export type DeepWaterResearchStage = z.infer<typeof DeepWaterResearchStageSchema>

export const DeepWaterResearchStagesSchema = z.array(DeepWaterResearchStageSchema)
  .length(5)
  .refine((stages) => stages.every((stage, index) =>
    stage.id === ['setup', 'search', 'research', 'summary', 'final_report'][index]), {
    message: 'Research stages must name each execution stage once in canonical order.',
  })

export const DeepWaterOutputTierSchema = z.enum(['full', 'summary'])

/** Separately retained summary: final delivery never replaces this receipt. */
export const DeepWaterSavedSummarySchema = z.object({
  fileId: z.string().uuid(),
  pageId: z.string().uuid().nullable(),
  spaceId: z.string().uuid().nullable(),
  truncated: z.boolean(),
}).strict()
