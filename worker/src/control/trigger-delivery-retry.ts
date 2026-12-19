import { captureWorkerRemoteFault } from '../instrument.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { redactDetectedSecrets, type AgentTriggerType } from '@nessie/schemas'
import { MAX_DELIVERY_RETRIES, computeNextRetryAt } from '@nessie/runtime'

// sp-webhook: trigger-delivery retry/backoff.
//
// A delivery whose dispatch transaction fails (e.g. a transient DB error while
// creating the run) is left in `failed` status with `retryCount` incremented and
// `nextRetryAt` set to an exponential-backoff instant. The worker poller
// (`retryFailedTriggerDeliveries`) re-attempts due deliveries, reusing the same
// delivery row so the `(trigger_id, dedupe_key)` uniqueness is preserved.
// The backoff policy itself lives in @nessie/runtime/scheduling so the API
// dispatch path and this worker poller share one source of truth.

/**
 * How long a claimed re-attempt stays hidden from other workers. Long enough for
 * a dispatch to finish and record its own outcome, short enough that a worker
 * killed mid-attempt returns the delivery to the queue promptly.
 */
const RETRY_CLAIM_LEASE_MS = 60_000

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

// Record (or update) a retryable `failed` delivery after a dispatch failure.
// Runs OUTSIDE the failed transaction so the bookkeeping survives the rollback.
// When `existingDeliveryId` is provided (a retry attempt) the row is updated in
// place; otherwise a new `failed` row is created so the poller can pick it up.
export const recordDeliveryFailure = async (
  prisma: Pick<Prisma.TransactionClient, 'agentTriggerDelivery'>,
  input: {
    publisherJobId?: string
    dedupeKey?: string | null
    error: unknown
    launchRevision?: string
    existingDeliveryId?: string
    retryLeaseUntil?: Date
    visibilityRevision?: string | null
    payload: Prisma.InputJsonValue
    retryCount: number
    /** Only on a fresh row: the update arm is a retry, which never restamps it. */
    runThreadId?: string
    preserveRetryBudget?: boolean
    deferralMs?: number
    /** Classified authority failures are terminal until a person repairs them. */
    retryable?: boolean
    classifiedHealthFailure?: boolean
    source: string
    triggerId: string
  },
): Promise<boolean> => {
  const nextRetryCount = input.retryCount + (input.preserveRetryBudget ? 0 : 1)
  // `>=`, not `>`: the poller selects `retryCount < MAX_DELIVERY_RETRIES`, so a
  // row that lands on exactly MAX kept a due `nextRetryAt` it would never be
  // picked up for — a delivery that reads as "retry pending" forever while
  // nothing retries it. Exhaustion is now the same boundary on both sides.
  const exhausted = nextRetryCount >= MAX_DELIVERY_RETRIES
  const retryAt = exhausted || input.retryable === false
    ? null
    : input.deferralMs === undefined ? computeNextRetryAt(input.retryCount)
    : new Date(Date.now() + input.deferralMs)
  // The same column holds the lease and the next due time. Settlement must
  // consume the lease even when the new delay lands on that exact timestamp.
  const nextRetryAt = retryAt && retryAt.getTime() === input.retryLeaseUntil?.getTime()
    ? new Date(retryAt.getTime() + 1)
    : retryAt
  const errorMessage = redactDetectedSecrets(errorMessageOf(input.error))
  const circuit = input.classifiedHealthFailure ? { circuitOutcomeRecorded: true } : {}

  if (input.existingDeliveryId) {
    const updated = await prisma.agentTriggerDelivery.updateMany({
      // A retry can lose its lease race to a successful delivery. Never turn
      // that already-settled occurrence back into a failure.
      where: { id: input.existingDeliveryId, triggerId: input.triggerId, status: 'failed',
        nextRetryAt: input.retryLeaseUntil, launchRevision: input.launchRevision,
        visibilityRevision: input.visibilityRevision },
      data: {
        status: 'failed',
        errorMessage,
        retryCount: nextRetryCount,
        nextRetryAt,
        ...circuit,
      },
    })
    return updated.count > 0
  }

  try {
    await prisma.agentTriggerDelivery.create({
      data: {
        eventPublisher: input.publisherJobId ? { queueJobId: input.publisherJobId } : undefined,
        launchRevision: input.launchRevision,
        visibilityRevision: input.visibilityRevision,
        triggerId: input.triggerId,
        dedupeKey: input.dedupeKey,
        payload: input.payload,
        runThreadId: input.runThreadId,
        source: input.source,
        status: 'failed',
        errorMessage,
        retryCount: nextRetryCount,
        nextRetryAt,
        ...circuit,
      },
    })
    return true
  } catch (error) {
    // A concurrent dispatch already owns this deduplicated occurrence.
    if (!input.dedupeKey || !(error instanceof Prisma.PrismaClientKnownRequestError)
      || error.code !== 'P2002') throw error
    return false
  }
}

type RetryReattempt = (
  prisma: PrismaClient,
  input: {
    dedupeKey?: string
    payload: unknown
    reuseDeliveryId: string
    retryLeaseUntil: Date
    visibilityRevision: string | null
    retryCount: number
    source: string
    triggerId: string
    type: AgentTriggerType
  },
) => Promise<void>

// Poller: pick up `failed` deliveries that are due (nextRetryAt <= now) and
// re-attempt them via the supplied dispatcher. The dispatcher reuses the
// delivery row and, on a fresh failure, increments backoff again.
export const retryFailedTriggerDeliveries = async (
  prisma: PrismaClient,
  reattempt: RetryReattempt,
  options: { limit?: number } = {},
): Promise<void> => {
  const limit = options.limit ?? 10

  // Claim, don't just read. A plain `findMany` let every worker replica select
  // the same due rows and re-attempt them concurrently: the per-(agent, thread)
  // lock serialises the resulting runs but not the distinct kickoff messages
  // they each pend, and the workflow path can create genuinely separate runs.
  // `FOR UPDATE SKIP LOCKED` inside a claiming UPDATE is the same shape the
  // scheduler's own `claimDueScheduledTriggers` uses — one row goes to exactly
  // one worker.
  //
  // The claim is a LEASE, not a clear. Setting `next_retry_at = NULL` would
  // make the claim exclusive but not crash-safe: a worker killed between
  // claiming and recording its failure would strand the delivery permanently,
  // because nothing else re-arms a row the poller can no longer select. Pushing
  // the timestamp forward instead keeps exclusivity (the row is not due again
  // while the lease holds) and restores it to the queue if the attempt dies —
  // the same trade the scheduler makes with `scheduler_claimed_at`. A handled
  // failure overwrites the lease with real backoff, and a success takes the row
  // out of `failed`, which the poller filters on anyway.
  const due = await prisma.$queryRaw<Array<{
    visibilityRevision: string | null
    dedupeKey: string | null
    id: string
    payload: unknown
    retryCount: number
    retryLeaseUntil: Date
    source: string | null
    triggerId: string
    type: AgentTriggerType
  }>>(
    Prisma.sql`
      WITH due AS (
        SELECT d.id
        FROM "agent_trigger_deliveries" AS d
        WHERE d."status" = 'failed'::"AgentTriggerDeliveryStatus"
          AND d."next_retry_at" IS NOT NULL
          AND d."next_retry_at" <= statement_timestamp() AT TIME ZONE 'UTC'
          AND d."retry_count" < ${MAX_DELIVERY_RETRIES}
        ORDER BY d."next_retry_at" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${limit}
      )
      UPDATE "agent_trigger_deliveries" AS d
      SET "next_retry_at" = (statement_timestamp() AT TIME ZONE 'UTC')
        + ${RETRY_CLAIM_LEASE_MS} * INTERVAL '1 millisecond'
      FROM due, "agent_triggers" AS t
      WHERE d."id" = due."id" AND t."id" = d."trigger_id"
      RETURNING
        d."visibility_revision" AS "visibilityRevision",
        d."dedupe_key" AS "dedupeKey",
        d."id",
        d."payload",
        d."retry_count" AS "retryCount",
        d."next_retry_at" AS "retryLeaseUntil",
        d."source",
        d."trigger_id" AS "triggerId",
        t."type"
    `,
  )

  for (const delivery of due) {
    try {
      await reattempt(prisma, {
        dedupeKey: delivery.dedupeKey ?? undefined,
        payload: delivery.payload,
        reuseDeliveryId: delivery.id,
        retryLeaseUntil: delivery.retryLeaseUntil,
        visibilityRevision: delivery.visibilityRevision,
        retryCount: delivery.retryCount,
        source: delivery.source ?? 'webhook',
        triggerId: delivery.triggerId,
        type: delivery.type,
      })
    } catch (error) {
      captureWorkerRemoteFault(error, 'trigger_retry', 'delivery_reattempt_failed')
      // The reattempt path records its own failure/backoff; only the unexpected
      // (non-dispatch) errors surface here.
      console.error('[worker.trigger-retry] reattempt failed', delivery.id, error)
    }
  }
}
