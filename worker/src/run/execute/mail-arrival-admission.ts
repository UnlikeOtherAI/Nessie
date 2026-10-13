import type { PrismaClient } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import { resolveEmailArrivalRunOwner } from '../../control/comms-arrival-access.js'

/** Mail can move to Spam, or lose its private owner authority, while a run
 * waits in queue. Recheck both before inference or any agent mail read. */
export const revalidateMailArrivalRun = async (
  prisma: PrismaClient,
  input: { triggerDeliveryId?: string | null },
): Promise<'admitted' | 'cancelled'> => {
  if (!input.triggerDeliveryId) return 'admitted'
  const delivery = await prisma.agentTriggerDelivery.findUnique({ where: { id: input.triggerDeliveryId },
    select: { payload: true,
      trigger: { select: { config: true, targetChannelId: true, enabled: true, status: true } } } })
  if (!delivery) return 'cancelled'
  if (!isJsonRecord(delivery.payload) || delivery.payload['eventType'] !== 'comms.email.received') return 'admitted'
  if (!delivery.trigger.enabled || delivery.trigger.status !== 'active') return 'cancelled'
  return await resolveEmailArrivalRunOwner(prisma, { payload: delivery.payload,
    config: delivery.trigger.config, targetChannelId: delivery.trigger.targetChannelId }) ? 'admitted' : 'cancelled'
}
