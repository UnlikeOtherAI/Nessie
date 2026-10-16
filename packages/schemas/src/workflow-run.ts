import { z } from 'zod'
import { TimestampSchema } from './schema-primitives.js'

export const WorkflowRunStatusSchema = z.enum(['pending', 'running', 'completed', 'failed', 'cancelled'])
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>

/** Last-run presentation only; inputs, outputs and history belong to the run surface. */
export const WorkflowRunSummarySchema = z.object({
  status: WorkflowRunStatusSchema,
  createdAt: TimestampSchema,
}).strict()
export type WorkflowRunSummary = z.infer<typeof WorkflowRunSummarySchema>
