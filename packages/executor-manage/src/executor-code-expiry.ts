import type { PrismaClient } from '@prisma/client'
import type { PairingAudit } from './executor-code-pairing.js'
import { lockPairing, revokePairingExecutor } from './executor-code-proof.js'

/** How long an expired code's row outlives its expiry, so a client that polls late still hears the outcome. */
export const EXECUTOR_PAIRING_CODE_RETENTION_MS = 24 * 60 * 60_000
const BATCH = 100
const MAX_BATCHES = 10

/**
 * Housekeeping for `executor_pairing_codes`, run by one API replica at a time.
 *
 * A claim activates its executor in the same transaction, so a claimed code
 * never waits on its machine any more. Rows claimed before that change could
 * still sit in `pending_pairing` with a code that ran out; those executors are
 * revoked, in every organisation. They never connected, so they hold no lease
 * to announce.
 *
 * Then every code row whose expiry is older than the retention window is
 * deleted — claimed, cancelled or never used — so the table stays bounded.
 * Both halves work in bounded batches along the `expires_at` index; a backlog
 * larger than one pass finishes on the following passes.
 */
export const sweepExecutorPairingCodes = async (
  prisma: PrismaClient, audit: PairingAudit, now = new Date(),
): Promise<{ revoked: number; deleted: number }> => {
  let revoked = 0
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const expired = await prisma.executorPairingCode.findMany({ where: {
      expiresAt: { lte: now }, confirmedAt: null, rejectedAt: null, executor: { status: 'pending_pairing' },
    }, select: { id: true }, orderBy: { expiresAt: 'asc' }, take: BATCH })
    for (const reference of expired) {
      revoked += await prisma.$transaction(async (tx) => {
        await lockPairing(tx, reference.id)
        const pairing = await tx.executorPairingCode.findUnique({
          where: { id: reference.id }, include: { executor: true },
        })
        if (!pairing?.executor || pairing.confirmedAt || pairing.rejectedAt
          || pairing.expiresAt > now || pairing.executor.status !== 'pending_pairing') return 0
        await revokePairingExecutor(tx, pairing.executor.id, 'The pairing code expired before it was finished.')
        await tx.executorPairingCode.update({ where: { id: pairing.id }, data: { rejectedAt: now } })
        await audit(tx, {
          action: 'executor.pairing.expired', executorId: pairing.executor.id,
          organizationId: pairing.executor.organizationId, userId: pairing.executor.pairingOwnerUserId,
        })
        return 1
      })
    }
    if (expired.length < BATCH) break
  }
  let deleted = 0
  const cutoff = new Date(now.getTime() - EXECUTOR_PAIRING_CODE_RETENTION_MS)
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    // A code still tying a never-activated executor waits for the revoke above.
    const stale = await prisma.executorPairingCode.findMany({ where: {
      expiresAt: { lt: cutoff },
      OR: [{ executorId: null }, { executor: { status: { not: 'pending_pairing' } } }],
    }, select: { id: true }, orderBy: { expiresAt: 'asc' }, take: BATCH })
    if (stale.length === 0) break
    deleted += (await prisma.executorPairingCode.deleteMany({
      where: { id: { in: stale.map((row) => row.id) }, expiresAt: { lt: cutoff } },
    })).count
    if (stale.length < BATCH) break
  }
  return { revoked, deleted }
}
