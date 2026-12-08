import type { PrismaClient } from '@prisma/client'
import { exponentialBackoffMs, providerFailureDetails, QueueRetryAfterError } from '@nessie/runtime'
import { classifyError } from '../error-classification.js'
import type { QueueAttempt } from '../tool-execution-errors.js'
import { LocalInferenceDispatchError } from './local-inference-dispatch.js'

/** The queue reason and task event of a run waiting for its model service to accept work again. */
export const PROVIDER_WAIT_REASON = 'provider_overloaded'
export const PROVIDER_WAIT_EVENT = 'run.provider_wait'

const FIRST_WAIT_MS = 60_000
const LONGEST_WAIT_MS = 15 * 60_000

/**
 * A model service that answered "overloaded", "try later" (a 5xx or 429) or a
 * personal computer that is restarting has said "not now", never "no". Only the
 * service's own answer counts: a database or tool error that happens to mention
 * a status is not a provider waiting to be asked again.
 */
export const isProviderWait = (error: unknown): boolean => {
  const reason = classifyError(error)
  if (reason === 'overloaded') return true
  if (reason !== 'transient' && reason !== 'rate_limit') return false
  return providerFailureDetails(error) !== undefined || error instanceof LocalInferenceDispatchError
}

/** One minute, then doubling to fifteen: long enough for an overloaded service to recover. */
export const providerWaitDelayMs = (queueAttempt: QueueAttempt): number =>
  exponentialBackoffMs({ attempt: Math.max(0, queueAttempt.attempt - 1), baseMs: FIRST_WAIT_MS,
    capMs: LONGEST_WAIT_MS })

/**
 * A run whose model service is overloaded waits instead of failing, interactive
 * or unattended alike. The queue makes its job visible again after a growing
 * delay without using up its retry budget, and the run resumes from its crash
 * checkpoint at the boundary before the refused call, as it does after a worker
 * restart. A person's Stop or Pause takes effect when it resumes. The wait is
 * recorded on the task, best-effort, so it shows why the run is quiet.
 */
export const waitForProvider = async (prisma: PrismaClient, input: {
  error: unknown; queueAttempt: QueueAttempt; runId: string; taskId: string
}): Promise<QueueRetryAfterError | null> => {
  if (!isProviderWait(input.error)) return null
  const delayMs = providerWaitDelayMs(input.queueAttempt)
  await prisma.taskEvent.create({ data: { taskId: input.taskId, eventType: PROVIDER_WAIT_EVENT, payload: {
    reason: classifyError(input.error), delayMs, attempt: input.queueAttempt.attempt,
    resumesAt: new Date(Date.now() + delayMs).toISOString(),
  } } }).catch((error: unknown) => {
    console.warn(`[worker] run ${input.runId}: could not record its wait for the model service`, error)
  })
  console.warn(`[worker] run ${input.runId}: the model service is busy; it resumes from its checkpoint `
    + `in ${Math.round(delayMs / 60_000)} min`)
  return new QueueRetryAfterError('The model service is busy; the run continues from its checkpoint.', delayMs,
    { reason: PROVIDER_WAIT_REASON, cause: input.error })
}
