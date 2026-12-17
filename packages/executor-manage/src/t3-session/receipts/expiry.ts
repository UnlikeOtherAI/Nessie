import { Prisma, type PrismaClient } from '@prisma/client'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { requireT3 } from '../broker/validation.js'

/** Bounded executor-scoped maintenance. Expiry erases spool bytes, never the
 * receipt, vault record or proof of an already observed engine commit.
 */
export async function expireT3Deliveries(prisma: PrismaClient, executorId: string, limit = 100, now = new Date()) {
  requireT3(Number.isSafeInteger(limit) && limit > 0 && limit <= 500, 'T3_INVALID_EXPIRY_LIMIT')
  return prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, executorId)
    const due = await tx.executorT3Delivery.findMany({ where: { executorId,
      expiresAt: { lte: now }, state: { not: 'expired' } },
    orderBy: [{ expiresAt: 'asc' }, { environmentId: 'asc' }, { correlationId: 'asc' }], take: limit })
    for (const delivery of due) {
      await tx.$queryRaw(Prisma.sql`SELECT command_id FROM executor_t3_command_receipts
        WHERE executor_id = ${executorId}::uuid AND environment_id = ${delivery.environmentId}
          AND command_id = ${delivery.commandId} FOR UPDATE`)
      await tx.executorT3Delivery.update({ where: { executorId_environmentId_correlationId: {
        executorId, environmentId: delivery.environmentId, correlationId: delivery.correlationId,
      } }, data: { state: 'expired', payloadCiphertext: null,
        expiredUnoffered: delivery.state === 'prepared' } })
      if (delivery.state !== 'prepared') await tx.executorT3CommandReceipt.updateMany({ where: {
        executorId, environmentId: delivery.environmentId, commandId: delivery.commandId, state: 'prepared',
      }, data: { state: 'unknown' } })
    }
    return { expired: due.length, mayHaveMore: due.length === limit }
  })
}
