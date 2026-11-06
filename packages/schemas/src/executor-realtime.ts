import { z } from 'zod'
import { ExecutorIdSchema, ExecutorStatusSchema } from '@nessie/executor-protocol/executor'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { ExecutorCodingSessionStatusSchema } from '@nessie/executor-protocol/executor-coding-sessions'
import { ExecutorSessionPendingSummarySchema } from '@nessie/executor-protocol/executor-session-requests'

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

/**
 * One coding session changed on its computer: its status, or what it is
 * waiting on its owner for. Sent to each person who may watch the session,
 * on their own user scope, the moment the executor reports it. It carries no
 * content — the session's page reads what is asked.
 */
export const ExecutorSessionChangedSchema = z.object({
  executorId: z.string().uuid(),
  sessionId: z.string().uuid(),
  status: ExecutorCodingSessionStatusSchema,
  pending: ExecutorSessionPendingSummarySchema.nullable(),
  updatedAt: z.string().datetime(),
}).strict()
export type ExecutorSessionChanged = z.infer<typeof ExecutorSessionChangedSchema>
