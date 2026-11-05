import { Prisma, type PrismaClient } from '@prisma/client'
import { queueJobLiveSql } from '@nessie/db'
import { OUTREACH_LIMITS, OUTREACH_SEND_TOPIC } from '@nessie/schemas'
import { finishOutreachBatchIfSettled, reviveOutreachBatch, settleStaleOutreachClaims } from '@nessie/team-admin'

import { enqueueOutreachRevival } from './pacing.js'

/**
 * What no job does for a batch (docs/standards/outreach.md → "Pause and
 * revive"): end a wait the worker owns once it is over, give a sending batch
 * whose chain of jobs broke a new one, and settle the claims a dead worker
 * left on a batch that is waiting for a person. Every write is conditional on
 * the state it read and every job a ten-minute key, so the sweep is safe to
 * run on every replica at once; the caller still holds `withSweepLock` so one
 * pass does the work (horizontal-scaling invariant 2).
 */

const BATCHES_PER_PASS = 50

/** `providerLimit` and `senderUnavailable` waits past their end go back to sending, with a job. */
export const reviveDueOutreachBatches = async (prisma: PrismaClient): Promise<number> => {
  const due = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM outreach_batches
     WHERE status = 'paused' AND pause_reason IN ('providerLimit', 'senderUnavailable')
       AND paused_until IS NOT NULL AND paused_until <= now() AND cancel_requested_at IS NULL
     ORDER BY paused_until LIMIT ${BATCHES_PER_PASS}
  `)
  let revived = 0
  for (const { id } of due) {
    const epochId = await reviveOutreachBatch(prisma, id)
    if (!epochId) continue
    await enqueueOutreachRevival(prisma, { authorityEpochId: epochId, batchId: id })
    revived += 1
  }
  return revived
}

/**
 * A batch still sending always has a live job: admission, a scheduled start,
 * a Resume, every slice and every pause queue the next before they let go.
 * One with none lost its chain — every attempt failed, or the enqueue did —
 * and is found by its jobs, never by when the batch was last written.
 */
export const reviveStalledOutreachBatches = async (prisma: PrismaClient): Promise<number> => {
  const stalled = await prisma.$queryRaw<Array<{ authorityEpochId: string; id: string }>>(Prisma.sql`
    SELECT b.id, b.current_authority_id AS "authorityEpochId" FROM outreach_batches b
     WHERE b.status = 'sending' AND b.current_authority_id IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM queue_jobs j
          WHERE j.topic = ${OUTREACH_SEND_TOPIC} AND j.payload->>'batchId' = b.id::text
            AND j.payload->>'authorityEpochId' = b.current_authority_id::text AND ${queueJobLiveSql('j')})
     ORDER BY b.updated_at LIMIT ${BATCHES_PER_PASS}
  `)
  for (const row of stalled) await enqueueOutreachRevival(prisma, { authorityEpochId: row.authorityEpochId,
    batchId: row.id })
  return stalled.length
}

/**
 * A paused batch has no job, so claims a dead worker left on it are settled
 * here — unknown when their key has a message under it, back to waiting when
 * not — and a cancel asked while it waited can then end it.
 */
export const settleHeldOutreachBatches = async (prisma: PrismaClient): Promise<number> => {
  const held = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT b.id FROM outreach_batches b
     WHERE b.status = 'paused' AND EXISTS (
       SELECT 1 FROM outreach_recipients r WHERE r.batch_id = b.id AND r.state = 'sending'
         AND r.claimed_at < now() - (${OUTREACH_LIMITS.staleClaimMs} * interval '1 millisecond'))
     ORDER BY b.updated_at LIMIT ${BATCHES_PER_PASS}
  `)
  for (const { id } of held) {
    await settleStaleOutreachClaims(prisma, id)
    await finishOutreachBatchIfSettled(prisma, id)
  }
  return held.length
}
