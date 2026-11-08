import { Prisma, type PrismaClient } from '@prisma/client'
import { expireT3Deliveries } from '../receipts/expiry.js'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'

/** Bounded global tick, called by the existing API maintenance lock/timer.
 * Select executor ids first so all paths keep connection-before-row lock order.
 */
export async function sweepT3Broker(prisma: PrismaClient, now = new Date()) {
  const due = await prisma.$queryRaw<{ executorId: string }[]>(Prisma.sql`
    SELECT DISTINCT executor_id::text AS "executorId" FROM (
      SELECT executor_id FROM executor_t3_relays WHERE expires_at <= ${now}
      UNION SELECT executor_id FROM executor_t3_deliveries WHERE expires_at <= ${now} AND state <> 'expired'
    ) pending LIMIT 20`)
  let erased = 0
  for (const { executorId } of due) {
    erased += await prisma.$transaction(async tx => {
      await lockExecutorConnection(tx, executorId)
      const rows = await tx.executorT3Relay.findMany({ where: { executorId, expiresAt: { lte: now } },
        orderBy: { expiresAt: 'asc' }, take: 100 })
      for (const row of rows) {
        if (row.commandId && row.state !== 'queued') await tx.executorT3CommandReceipt.updateMany({ where: {
          executorId, environmentId: row.environmentId, commandId: row.commandId, state: 'prepared',
        }, data: { state: 'unknown' } })
        // No transcript/relay archive: receipt metadata has its own durable table.
        await tx.executorT3Relay.delete({ where: { executorId_environmentId_correlationId: {
          executorId, environmentId: row.environmentId, correlationId: row.correlationId,
        } } })
      }
      return rows.length
    })
    await expireT3Deliveries(prisma, executorId, 100, now)
  }
  return { erased, mayHaveMore: due.length === 20 }
}
