import type { LocalInferenceAttempt, Prisma, RunStatus } from '@prisma/client'

import { NOTIFY_PAYLOAD_LIMIT_BYTES } from './realtime-publish.js'

/** A newer Computer connection found this prompt before any lease was issued. */
export const LOCAL_CLI_RECONNECTED_BEFORE_PICKUP = 'local_cli_reconnected_before_pickup'

type Tx = Prisma.TransactionClient
export type LocalInferenceAttemptLifecycle = 'active' | 'completed' | 'cancelled' | 'expired' | 'fenced'

/** Serialize prompt delivery with cancellation and every owning-run status write. */
export const lockLocalInferenceRun = async (tx: Tx, runId: string): Promise<{
  status: RunStatus; cancelRequestedAt: Date | null
} | null> => {
  const rows = await tx.$queryRaw<Array<{ status?: RunStatus; cancelRequestedAt?: Date | null }>>`
    SELECT status::text AS status, cancel_requested_at AS "cancelRequestedAt"
    FROM runs WHERE id = ${runId}::uuid FOR NO KEY UPDATE
  `
  const row = Array.isArray(rows) ? rows[0] : undefined
  if (row && typeof row.status === 'string') {
    return { status: row.status, cancelRequestedAt: row.cancelRequestedAt ?? null }
  }
  return tx.run.findUnique({ where: { id: runId }, select: { status: true, cancelRequestedAt: true } })
}

/** A server fence stops delivery; only the host's terminal proof releases physical capacity. */
export const inspectLocalInferenceAttemptLifecycle = async (tx: Tx, input: {
  attemptId: string; dispatchFence?: number; hostId?: string; now?: Date
}): Promise<{ state: LocalInferenceAttemptLifecycle; attempt: LocalInferenceAttempt | null }> => {
  const where = { id: input.attemptId, ...(input.hostId ? { hostId: input.hostId } : {}),
    ...(input.dispatchFence === undefined ? {} : { dispatchFence: input.dispatchFence }) }
  const identity = await tx.localInferenceAttempt.findFirst({ where, select: { runId: true } })
  if (!identity) return { state: 'fenced', attempt: null }
  const run = await lockLocalInferenceRun(tx, identity.runId)
  await tx.$queryRaw`SELECT id FROM local_inference_attempts WHERE id = ${input.attemptId}::uuid FOR UPDATE`
  const attempt = await tx.localInferenceAttempt.findFirst({ where })
  if (!attempt || attempt.runId !== identity.runId) return { state: 'fenced', attempt: null }
  if (attempt.state === 'completed') return { state: 'completed', attempt }
  if (attempt.state === 'cancelled' || attempt.state === 'expired') return { state: attempt.state, attempt }
  if (attempt.state === 'failed') return { state: 'fenced', attempt }
  const now = input.now ?? new Date()
  const cancelled = run?.status === 'cancelled' || Boolean(run?.cancelRequestedAt)
  const inactive = !run || run.status !== 'running'
  const deadlineExceeded = attempt.deadlineAt <= now
  const expired = deadlineExceeded || Boolean(attempt.leaseExpiresAt && attempt.leaseExpiresAt <= now)
  if (!cancelled && !inactive && !expired) return { state: 'active', attempt }
  const state = cancelled ? 'cancelled' : inactive ? 'failed' : 'expired'
  const failureReason = cancelled ? 'cancelled' : inactive ? 'run_inactive'
    : deadlineExceeded ? 'deadline_exceeded' : 'lease_expired'
  await tx.localInferenceAttempt.updateMany({
    where: { id: attempt.id, dispatchFence: attempt.dispatchFence, state: { in: ['queued', 'leased', 'accepted'] } },
    data: { state, failureReason, terminalAt: now },
  })
  return { state: inactive && !cancelled ? 'fenced' : cancelled ? 'cancelled' : 'expired',
    attempt: { ...attempt, state, failureReason, terminalAt: now } }
}

/**
 * The durable local-inference facts, announced on one channel: an attempt was
 * queued for a host, leased by it, answered by its receipt, or cancelled.
 * Frames never travel here (they relay over sockets and are never stored).
 */
export const LOCAL_INFERENCE_WAKE_CHANNEL = 'nessie_local_inference'
export type LocalInferenceWakeEvent = 'queued' | 'leased' | 'result' | 'cancelled' | 'host_revoked'
export type LocalInferenceWake = {
  attemptId: string; hostId: string; resourceId: string | null; event: LocalInferenceWakeEvent
}

const WAKE_EVENTS = new Set<string>(['queued', 'leased', 'result', 'cancelled', 'host_revoked'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Announce a fact inside the transaction that made it durable, so a listener
 * never wakes before it can read the row. The host's physical resource is
 * read here when the caller does not already hold it.
 */
export const notifyLocalInferenceAttempt = async (tx: Tx, input: {
  attemptId: string; event: LocalInferenceWakeEvent; hostId: string; resourceId?: string | null
}): Promise<void> => {
  const resourceId = input.resourceId !== undefined ? input.resourceId : (await tx.localInferenceHost.findUnique({
    where: { id: input.hostId }, select: { inferenceResourceId: true },
  }))?.inferenceResourceId ?? null
  const wake: LocalInferenceWake = { attemptId: input.attemptId, hostId: input.hostId, resourceId, event: input.event }
  const payload = JSON.stringify(wake)
  if (Buffer.byteLength(payload, 'utf8') > NOTIFY_PAYLOAD_LIMIT_BYTES) {
    throw new Error('A local inference notification exceeds the notify payload limit.')
  }
  await tx.$executeRaw`SELECT pg_notify(${LOCAL_INFERENCE_WAKE_CHANNEL}, ${payload})`
}

/** Strict read of a notification; anything else on the channel is ignored. */
export const parseLocalInferenceWake = (payload: string): LocalInferenceWake | null => {
  let value: unknown
  try { value = JSON.parse(payload) } catch { return null }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const wake = value as Record<string, unknown>
  if (typeof wake.attemptId !== 'string' || !UUID.test(wake.attemptId)
    || typeof wake.hostId !== 'string' || !UUID.test(wake.hostId)
    || !(wake.resourceId === null || typeof wake.resourceId === 'string' && UUID.test(wake.resourceId))
    || typeof wake.event !== 'string' || !WAKE_EVENTS.has(wake.event)) return null
  return {
    attemptId: wake.attemptId, event: wake.event as LocalInferenceWakeEvent,
    hostId: wake.hostId, resourceId: wake.resourceId as string | null,
  }
}
