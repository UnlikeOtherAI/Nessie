import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { OUTREACH_SEND_TOPIC, type OutreachSendJob } from '@nessie/schemas'

/**
 * How fast a batch goes out and how its jobs are named
 * (docs/standards/outreach.md → "Delivery"). One job sends at most one
 * minute's pace (`OUTREACH_PACING`) and queues the next for the following
 * minute; the minute is the job's key, so replicas, retries and the sweep
 * that revives a batch collapse onto one job (horizontal-scaling invariants
 * 2 and 3).
 */

/** One batch job's minute, and the queue key every follow-on job is named by. */
export const OUTREACH_SEND_INTERVAL_MS = 60_000

/**
 * No message is begun later than this after its slice was claimed. A text
 * takes a few seconds and twenty fit well inside it; the window is what keeps
 * a slow provider from carrying a claim towards the four-minute horizon
 * (`OUTREACH_LIMITS.staleClaimMs`), past which another worker may settle it.
 */
export const OUTREACH_SEND_WINDOW_MS = 90_000

/** This many provider refusals in a row, with nothing accepted between, is the provider refusing the sender. */
export const OUTREACH_REFUSALS_IN_A_ROW = 3

/** A batch that lost its job chain is given a new one at most this often: the revival key's bucket. */
export const OUTREACH_REVIVE_BUCKET_MS = 10 * 60_000

/** How often each worker looks for scheduled, paused, stalled and cancelling batches. */
export const OUTREACH_SWEEP_INTERVAL_MS = 60_000

/**
 * Queues a batch's next job `delayMs` from now, named by the minute it falls
 * in on the database's clock, so workers whose clocks disagree still name the
 * same job. The key pins the epoch: a job queued under an earlier Send or
 * Resume can never stand in for the current one's.
 */
export const enqueueOutreachSend = async (
  db: Pick<PrismaClient, '$executeRaw' | '$queryRaw'>,
  job: OutreachSendJob & { delayMs?: number },
): Promise<boolean> => {
  const delayMs = Math.max(0, Math.trunc(job.delayMs ?? 0))
  const [due] = await db.$queryRaw<Array<{ bucket: bigint }>>(Prisma.sql`
    SELECT floor((extract(epoch FROM now()) * 1000 + ${delayMs}) / ${OUTREACH_SEND_INTERVAL_MS})::bigint AS bucket
  `)
  if (!due) throw new Error('The database did not answer with its clock.')
  const payload: OutreachSendJob = { authorityEpochId: job.authorityEpochId, batchId: job.batchId }
  return enqueueQueueJob(db, {
    delayMs,
    idempotencyKey: `outreach-send:${job.batchId}:${job.authorityEpochId}:${due.bucket}`,
    payload,
    topic: OUTREACH_SEND_TOPIC,
  })
}

/** The revival of a batch whose chain broke, named by its ten minutes so N sweeps queue it once. */
export const enqueueOutreachRevival = async (
  db: Pick<PrismaClient, '$executeRaw' | '$queryRaw'>,
  job: OutreachSendJob,
): Promise<boolean> => {
  const [due] = await db.$queryRaw<Array<{ bucket: bigint }>>(Prisma.sql`
    SELECT floor(extract(epoch FROM now()) * 1000 / ${OUTREACH_REVIVE_BUCKET_MS})::bigint AS bucket
  `)
  if (!due) throw new Error('The database did not answer with its clock.')
  const payload: OutreachSendJob = { authorityEpochId: job.authorityEpochId, batchId: job.batchId }
  return enqueueQueueJob(db, {
    idempotencyKey: `outreach-send:${job.batchId}:${job.authorityEpochId}:revive:${due.bucket}`,
    payload,
    topic: OUTREACH_SEND_TOPIC,
  })
}
