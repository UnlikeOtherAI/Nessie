import { Prisma, type PrismaClient } from '@prisma/client'
import { expireT3Deliveries } from '../receipts/expiry.js'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'

/** Bounded global tick, called by the existing API maintenance lock/timer.
 * Select executor ids first so all paths keep connection-before-row lock order.
 */
export async function sweepT3Broker(prisma: PrismaClient, now = new Date()) {
  const due = await prisma.$queryRaw<{ executorId: string }[]>(Prisma.sql`
    SELECT executor_id::text AS "executorId" FROM (
      SELECT executor_id, expires_at FROM executor_t3_relays WHERE expires_at <= ${now}
      UNION ALL SELECT executor_id, expires_at FROM executor_t3_deliveries
        WHERE expires_at <= ${now} AND state <> 'expired'
      UNION ALL SELECT executor_id, expires_at FROM executor_t3_runtimes WHERE expires_at <= ${now}
      UNION ALL SELECT executor_id, inspection_runtime_expires_at AS expires_at FROM executor_t3_environments
        WHERE inspection_runtime_expires_at IS NOT NULL AND inspection_runtime_expires_at <= ${now}
    ) pending GROUP BY executor_id ORDER BY min(expires_at), executor_id LIMIT 20`)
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
      const runtimes = await tx.executorT3Runtime.findMany({ where: { executorId, expiresAt: { lte: now } },
        select: { environmentId: true }, orderBy: { expiresAt: 'asc' }, take: 100 })
      if (runtimes.length) await tx.executorT3Runtime.deleteMany({ where: {
        executorId, environmentId: { in: runtimes.map(row => row.environmentId) }, expiresAt: { lte: now },
      } })
      const inspections = await tx.executorT3Environment.findMany({
        where: { executorId, inspectionRuntimeExpiresAt: { lte: now } },
        select: { environmentId: true }, orderBy: { inspectionRuntimeExpiresAt: 'asc' }, take: 100 })
      if (inspections.length) await tx.executorT3Environment.updateMany({ where: {
        executorId, environmentId: { in: inspections.map(row => row.environmentId) }, inspectionRuntimeExpiresAt: { lte: now },
      }, data: { inspectionRuntime: Prisma.DbNull, inspectionRuntimeExpiresAt: null } })
      return rows.length
    })
    await expireT3Deliveries(prisma, executorId, 100, now)
  }
  return { erased, mayHaveMore: due.length === 20 }
}
