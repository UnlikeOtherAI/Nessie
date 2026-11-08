import type { ExecutorT3Relay, Prisma } from '@prisma/client'

export async function eraseT3Attempt(tx: Prisma.TransactionClient, row: ExecutorT3Relay) {
  if (!row.commandId) return
  await tx.executorT3Delivery.updateMany({ where: { executorId: row.executorId, environmentId: row.environmentId,
    correlationId: row.correlationId }, data: { payloadCiphertext: null } })
  if (row.state !== 'queued') await tx.executorT3CommandReceipt.updateMany({ where: {
    executorId: row.executorId, environmentId: row.environmentId, commandId: row.commandId, state: 'prepared',
  }, data: { state: 'unknown' } })
}

export async function retireT3Relay(tx: Prisma.TransactionClient, row: ExecutorT3Relay) {
  if (['complete', 'cancelled', 'expired'].includes(row.state)) return
  await tx.executorT3Relay.update({ where: { executorId_environmentId_correlationId: {
    executorId: row.executorId, environmentId: row.environmentId, correlationId: row.correlationId,
  } }, data: { state: 'cancelled', requestCiphertext: null, responseCiphertext: null, responseBytes: 0 } })
  await eraseT3Attempt(tx, row)
}
