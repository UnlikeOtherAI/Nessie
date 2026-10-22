import type { PrismaClient } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import { resolveRunTriggerDelivery } from '@nessie/team-admin'
import { resolveEmailArrivalRunOwner } from '../../control/comms-arrival-access.js'

/** Physical continuations inherit authority through the original receipt's
 * immutable lineage. They never claim its unique delivery-to-run relation. */
export const revalidateMailArrivalRun = async (
  prisma: PrismaClient,
  input: { id: string; agentId: string; threadId: string; organizationId: string;
    triggerId?: string | null; triggerDeliveryId?: string | null },
  humanAuthorityAdmission?: import('@nessie/runtime').HumanAuthorityAdmission,
): Promise<'admitted' | 'cancelled'> => {
  if (!input.triggerId && !input.triggerDeliveryId) return 'admitted'
  const source = await resolveRunTriggerDelivery(prisma, { runId: input.id, agentId: input.agentId,
    threadId: input.threadId, organizationId: input.organizationId })
  if (!source) {
    // Losing a mail receipt cannot turn unattended mail into ordinary chat.
    // Unrelated triggers retain their own admission and continuation rules.
    const trigger = input.triggerId ? await prisma.agentTrigger.findFirst({ where: {
      id: input.triggerId, agentId: input.agentId, agent: { organizationId: input.organizationId },
    }, select: { config: true } }) : null
    const config = trigger?.config
    return isJsonRecord(config) && Array.isArray(config['events'])
      && config['events'].includes('comms.email.received') ? 'cancelled' : 'admitted'
  }
  const delivery = await prisma.agentTriggerDelivery.findUnique({ where: { id: source.triggerDeliveryId },
    select: { payload: true, triggerId: true,
      trigger: { select: { id: true, agentId: true, config: true, targetChannelId: true,
        enabled: true, status: true } } } })
  if (!delivery || delivery.triggerId !== source.triggerId) return 'cancelled'
  if (!isJsonRecord(delivery.payload) || delivery.payload['eventType'] !== 'comms.email.received') return 'admitted'
  if (!delivery.trigger.agentId || delivery.trigger.agentId !== input.agentId
    || !delivery.trigger.enabled || delivery.trigger.status !== 'active') return 'cancelled'
  return await resolveEmailArrivalRunOwner(prisma, { payload: delivery.payload,
    triggerId: delivery.trigger.id, agentId: delivery.trigger.agentId,
    config: delivery.trigger.config, targetChannelId: delivery.trigger.targetChannelId }, { humanAuthorityAdmission }) ? 'admitted' : 'cancelled'
}
