import type { PrismaClient } from '@prisma/client'
import { exponentialBackoffMs, providerFailureDetails, QueueRetryAfterError } from '@nessie/runtime'
import { classifyError } from '../error-classification.js'
import type { QueueAttempt } from '../tool-execution-errors.js'

/** The queue reason and task event of a run waiting for its model service to accept work again. */
export const PROVIDER_WAIT_REASON = 'provider_overloaded'
export const PROVIDER_WAIT_EVENT = 'run.provider_wait'

const FIRST_WAIT_MS = 60_000
const LONGEST_WAIT_MS = 15 * 60_000
/** A wait that starts this soon after the last one resumed is the same wait: the run met the busy service again. */
const SAME_WAIT_MS = 10 * 60_000
/** After this long waiting without a break, the person is told once; the run keeps waiting. */
export const LONG_PROVIDER_WAIT_MS = 2 * 60 * 60_000

/**
 * The model service said "not now" in so many words: an overloaded answer
 * (503, 529, Ledger's admission interrupted before dispatch), or a 429 or 5xx
 * that names when to call again (`Retry-After`). Anything else — a plain 500, a
 * 429 with no retry time — takes the ordinary quick retries and then fails, so a
 * request the service will never accept cannot keep a run waiting for ever.
 */
export const isProviderWait = (error: unknown): boolean => {
  const reason = classifyError(error)
  if (reason === 'overloaded') return true
  if (reason !== 'transient' && reason !== 'rate_limit') return false
  const details = providerFailureDetails(error)
  const status = details?.statusCode
  return details?.retryAfterMs !== undefined && status !== undefined && (status === 429 || status >= 500)
}

/** One minute, then doubling to fifteen, or later when the service named a later time. */
export const providerWaitDelayMs = (queueAttempt: QueueAttempt, retryAfterMs?: number): number =>
  Math.max(retryAfterMs ?? 0, exponentialBackoffMs({ attempt: Math.max(0, queueAttempt.attempt - 1),
    baseMs: FIRST_WAIT_MS, capMs: LONGEST_WAIT_MS }))

type WaitRecord = { resumesAt?: unknown; waitingSince?: unknown; told?: unknown }

/** When this unbroken wait began, and whether the person has been told about it already. */
const currentWait = async (prisma: PrismaClient, taskId: string, now: number) => {
  const last = await prisma.taskEvent.findFirst({ where: { taskId, eventType: PROVIDER_WAIT_EVENT },
    orderBy: { createdAt: 'desc' }, select: { payload: true } })
  const record = (last?.payload ?? {}) as WaitRecord
  const resumed = typeof record.resumesAt === 'string' ? Date.parse(record.resumesAt) : Number.NaN
  const since = typeof record.waitingSince === 'string' ? Date.parse(record.waitingSince) : Number.NaN
  if (!Number.isFinite(resumed) || !Number.isFinite(since) || now - resumed > SAME_WAIT_MS) {
    return { waitingSince: now, told: false }
  }
  return { waitingSince: since, told: record.told === true }
}

/**
 * A run whose model service is overloaded waits instead of failing, interactive
 * or unattended alike. The queue makes its job visible again after a growing
 * delay without using up its retry budget, and the run resumes from its crash
 * checkpoint at the boundary before the refused call, as it does after a worker
 * restart. A person's Stop or Pause brings the job forward and takes effect at
 * once (`wakeDelayedRunJob`). No time limit ends the wait: after two hours
 * without a break the person the run works for is told once (`tellLongWait`),
 * and the run keeps waiting. The wait is recorded on the task, best-effort, so
 * it shows why the run is quiet.
 */
export const waitForProvider = async (prisma: PrismaClient, input: {
  error: unknown; queueAttempt: QueueAttempt; runId: string; taskId: string
  tellLongWait?: () => Promise<void>
}): Promise<QueueRetryAfterError | null> => {
  if (!isProviderWait(input.error)) return null
  const now = Date.now()
  const delayMs = providerWaitDelayMs(input.queueAttempt, providerFailureDetails(input.error)?.retryAfterMs)
  const wait = await currentWait(prisma, input.taskId, now).catch(() => ({ waitingSince: now, told: false }))
  let told = wait.told
  if (!told && now - wait.waitingSince >= LONG_PROVIDER_WAIT_MS && input.tellLongWait) {
    told = await input.tellLongWait().then(() => true, (error: unknown) => {
      console.warn(`[worker] run ${input.runId}: could not tell the person about its long wait`, error)
      return false
    })
  }
  await prisma.taskEvent.create({ data: { taskId: input.taskId, eventType: PROVIDER_WAIT_EVENT, payload: {
    reason: classifyError(input.error), delayMs, attempt: input.queueAttempt.attempt,
    resumesAt: new Date(now + delayMs).toISOString(),
    waitingSince: new Date(wait.waitingSince).toISOString(), told,
  } } }).catch((error: unknown) => {
    console.warn(`[worker] run ${input.runId}: could not record its wait for the model service`, error)
  })
  console.warn(`[worker] run ${input.runId}: the model service is busy; it resumes from its checkpoint `
    + `in ${Math.round(delayMs / 60_000)} min`)
  return new QueueRetryAfterError('The model service is busy; the run continues from its checkpoint.', delayMs,
    { reason: PROVIDER_WAIT_REASON, cause: input.error })
}
