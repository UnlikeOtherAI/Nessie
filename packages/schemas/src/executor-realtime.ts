import { z } from 'zod'
import { ExecutorIdSchema, ExecutorRecordResponseSchema, ExecutorStatusSchema } from '@nessie/executor-protocol/executor'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { ExecutorCodingSessionStatusSchema } from '@nessie/executor-protocol/executor-coding-sessions'
import { ExecutorSessionPendingSummarySchema } from '@nessie/executor-protocol/executor-session-requests'

/**
 * A computer as Nessie's own reads return it: the wire record, plus whether
 * its owner has paused it on the computer itself (heartbeat `ownerPaused`).
 * Present only while paused; Nessie's own pause is `status: 'paused'`.
 */
export const ExecutorComputerRecordSchema = ExecutorRecordResponseSchema.extend({
  ownerPausedAt: TimestampSchema.optional(),
})
export type ExecutorComputerRecord = z.infer<typeof ExecutorComputerRecordSchema>

/** A browser's own add-computer attempt; a retained target is independently authorized. */
export const ExecutorPairingOutcomeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('waiting') }).strict(),
  z.object({ status: z.literal('cancelled') }).strict(),
  z.object({ status: z.literal('reused'), retainedExecutorId: ExecutorIdSchema }).strict(),
])

/** Live presence only. Machine policy, programs and paths never travel here. */
export const ExecutorStatusChangedSchema = z.object({
  executorId: ExecutorIdSchema,
  status: ExecutorStatusSchema,
  lastSeenAt: TimestampSchema.nullable(),
  /** Set while its owner has paused it on the computer; absent from a server that predates it. */
  ownerPausedAt: TimestampSchema.nullable().optional(),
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
  transcriptCursor: z.number().int().nonnegative().optional(),
  transcriptOnly: z.literal(true).optional(),
}).strict()
export type ExecutorSessionChanged = z.infer<typeof ExecutorSessionChangedSchema>
