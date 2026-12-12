import type { Prisma } from '@prisma/client'

/** Start downstream fixture checks from a delivered human action. */
export const seedExplicitStartDelivery = async (
  db: Pick<Prisma.TransactionClient, 'agentTrigger' | 'agentTriggerDelivery'>,
  input: {
    agentId: string; userId: string; organizationId: string; teamId: string; uoaSubject?: string;
    kind: string; subjectId: string;
  },
) => {
  const { agentId, userId: actorId, ...binding } = input
  const trigger = await db.agentTrigger.create({ data: {
    agentId, type: 'manual', status: 'paused', enabled: false,
  } })
  const delivery = await db.agentTriggerDelivery.create({ data: {
    triggerId: trigger.id, status: 'delivered', source: 'explicit_human_start',
    payload: { ...binding, actorId },
  } })
  return { triggerId: trigger.id, triggerDeliveryId: delivery.id }
}
