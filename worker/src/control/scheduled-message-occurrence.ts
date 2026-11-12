import type { Prisma } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import { findExistingDelivery, occurrenceAlreadyHandled } from './trigger-delivery-identity.js'

/** Pause, rearm, edit and exact-message persistence serialize on the trigger row. */
export const lockScheduledMessageOccurrence = async (tx: Prisma.TransactionClient, input: {
  trigger: { id: string; agentId: string; targetChannelId: string; targetThreadId: string }
  payload: unknown; schedulerClaimId?: string; dedupeKey?: string;
  retry?: { reuseDeliveryId?: string };
}): Promise<boolean> => {
  await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${input.trigger.id}::uuid FOR UPDATE`
  const current = await tx.agentTrigger.findUnique({ where: { id: input.trigger.id } })
  const revision = isJsonRecord(input.payload) ? input.payload.scheduleRevision : undefined
  const terminalRetry = input.retry?.reuseDeliveryId && current?.status === 'paused' && current.nextRunAt === null
  if (!current || !current.enabled || current.status !== 'active' && !terminalRetry
    || typeof revision !== 'number' || current.scheduleRevision !== revision
    || current.agentId !== input.trigger.agentId || current.targetChannelId !== input.trigger.targetChannelId
    || current.targetThreadId !== input.trigger.targetThreadId
    || input.schedulerClaimId !== undefined && current.schedulerClaimId !== input.schedulerClaimId) {
    if (input.retry?.reuseDeliveryId) await tx.agentTriggerDelivery.updateMany({
      where: { id: input.retry.reuseDeliveryId, triggerId: input.trigger.id, status: 'failed' },
      data: { nextRetryAt: null },
    })
    return false
  }
  // Two retry holders can both pass the earlier read. Recheck after the shared lock.
  const delivery = await findExistingDelivery(tx, { triggerId: input.trigger.id, dedupeKey: input.dedupeKey })
  return !occurrenceAlreadyHandled(delivery, input.retry)
}
