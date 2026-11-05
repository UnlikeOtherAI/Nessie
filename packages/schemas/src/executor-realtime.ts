import { z } from 'zod'
import { ExecutorIdSchema, ExecutorStatusSchema } from '@nessie/executor-protocol/executor'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/** Live presence only. Machine policy, programs and paths never travel here. */
export const ExecutorStatusChangedSchema = z.object({
  executorId: ExecutorIdSchema,
  status: ExecutorStatusSchema,
  lastSeenAt: TimestampSchema.nullable(),
  statusDetail: z.string().nullable(),
  updatedAt: TimestampSchema,
  removed: z.boolean(),
})
export type ExecutorStatusChanged = z.infer<typeof ExecutorStatusChangedSchema>
