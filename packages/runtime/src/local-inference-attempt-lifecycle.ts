import type { LocalInferenceAttempt, Prisma, RunStatus } from '@prisma/client'

type Tx = Prisma.TransactionClient
export type LocalInferenceAttemptLifecycle = 'active' | 'completed' | 'cancelled' | 'expired' | 'fenced'

/** Serialize prompt delivery with cancellation and every owning-run status write. */
export const lockLocalInferenceRun = async (tx: Tx, runId: string): Promise<{
  status: RunStatus; cancelRequestedAt: Date | null
} | null> => {
  await tx.$queryRaw`SELECT id FROM runs WHERE id = ${runId}::uuid FOR NO KEY UPDATE`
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
