import { z } from 'zod'
import { ExecutorSessionPendingSummarySchema } from '@nessie/executor-protocol/executor-session-requests'

/**
 * Why an `executor_session` alert was written for a session's owner
 * (docs/executor-protocol/live-sessions.md → "Alerts"): it started waiting on
 * them for something they can answer, or a running session finished a turn,
 * failed or closed. Also the fourth segment of the row's `eventKey`.
 */
export const EXECUTOR_SESSION_ALERT_REASONS = ['waiting', 'turn_finished', 'failed', 'closed'] as const
export const ExecutorSessionAlertReasonSchema = z.enum(EXECUTOR_SESSION_ALERT_REASONS)
export type ExecutorSessionAlertReason = z.infer<typeof ExecutorSessionAlertReasonSchema>

/** What the writer stores on the row. `teamId` is the local team the computer is visible in. */
export const ExecutorSessionAlertMetadataSchema = z.object({
  reason: ExecutorSessionAlertReasonSchema,
  pendingKind: ExecutorSessionPendingSummarySchema.shape.kind.nullable(),
  teamId: z.string().uuid(),
}).strict()
export type ExecutorSessionAlertMetadata = z.infer<typeof ExecutorSessionAlertMetadataSchema>

/**
 * What an `executor_session` row says on the bell: why, and which session on
 * which computer, by the names they have when the bell is read. The bell is
 * its owner's alone; a push says none of this (it reaches a lock screen).
 */
export const ExecutorSessionAlertSummarySchema = z.object({
  reason: ExecutorSessionAlertReasonSchema,
  /** For `waiting`: approval, question or secret. */
  pendingKind: ExecutorSessionPendingSummarySchema.shape.kind.nullable(),
  sessionId: z.string().uuid(),
  title: z.string().nullable(),
  executorLabel: z.string().nullable(),
})
export type ExecutorSessionAlertSummary = z.infer<typeof ExecutorSessionAlertSummarySchema>

/**
 * `executor.session.alert` queue job: ring the owner's devices for one alert
 * the intake wrote. Queued in the intake transaction with the row's event key
 * as its idempotency key; the worker re-reads the row and the session before
 * it rings anything.
 */
export const EXECUTOR_SESSION_ALERT_TOPIC = 'executor.session.alert'
export const ExecutorSessionAlertJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  userId: z.string().uuid(),
  executorId: z.string().uuid(),
  sessionId: z.string().uuid(),
  reason: ExecutorSessionAlertReasonSchema,
  eventKey: z.string().min(1).max(300),
}).strict()
export type ExecutorSessionAlertJobPayload = z.infer<typeof ExecutorSessionAlertJobPayloadSchema>
