import { z } from 'zod'

const RunStopSchema = z.object({
  checkpointId: z.string().min(1).optional(),
  continuable: z.boolean(),
  runId: z.string().min(1),
  stopReason: z.string().min(1),
})

export const readRunStop = (
  metadata: Record<string, unknown> | undefined,
): z.infer<typeof RunStopSchema> | null => {
  const parsed = RunStopSchema.safeParse(metadata?.runStop)
  if (!parsed.success) return null
  // Nothing to resume from without an unconsumed checkpoint id.
  if (!parsed.data.continuable || !parsed.data.checkpointId) return null
  return parsed.data
}

const RunRestartSchema = z.object({
  restartable: z.literal(true),
  runId: z.string().min(1),
})

export const readRunRestart = (
  metadata: Record<string, unknown> | undefined,
): z.infer<typeof RunRestartSchema> | null => {
  const parsed = RunRestartSchema.safeParse(metadata?.runRestart)
  return parsed.success ? parsed.data : null
}

const WorkflowRunCardSchema = z.object({
  installationId: z.string().uuid(),
  status: z.enum(['completed', 'failed']),
  workflowRunId: z.string().uuid(),
})

export const readWorkflowRunCard = (
  metadata: Record<string, unknown> | undefined,
): z.infer<typeof WorkflowRunCardSchema> | null => {
  const parsed = WorkflowRunCardSchema.safeParse(metadata?.workflowRun)
  return parsed.success ? parsed.data : null
}

export const readOutcomeJobId = (metadata: unknown): string | null => {
  if (!metadata || typeof metadata !== 'object') return null
  const id = (metadata as Record<string, unknown>).outcomeJobId
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null
}

export const TodoRefSchema = z.object({ todoId: z.string().uuid() })
