import type { Prisma } from '@prisma/client'

type MailSource = 'clients.reply' | 'clients.service' | 'agent-email.inbound'

const TRIGGER_NAMES: Record<MailSource, string> = {
  'clients.reply': 'Clients channel responder',
  'clients.service': 'Clients service request',
  'agent-email.inbound': 'Incoming agent email',
}

type Source = { source: MailSource; sourceId: string; agentId: string; channelId: string; endpointId?: string }
const sourceKey = (source: MailSource, id: string) => `${source}:${id}`

export const ensureManagedMailTrigger = async (
  tx: Prisma.TransactionClient, input: Source, enable?: boolean,
) => {
  const managedSourceKey = sourceKey(input.source, input.sourceId)
  return tx.agentTrigger.upsert({
    where: { managedSourceKey },
    create: { managedSourceKey, agentId: input.agentId, targetChannelId: input.channelId,
      type: 'event', name: TRIGGER_NAMES[input.source], config: { managedMailSource: input.source,
        ...(input.endpointId ? { managedClientsEndpointId: input.endpointId } : {}) } },
    update: { targetChannelId: input.channelId, ...(enable ? { enabled: true, status: 'active' } : {}) },
    select: { id: true, agentId: true, enabled: true, status: true },
  })
}

export const pauseManagedClientsResponder = (tx: Prisma.TransactionClient, accessId: string) =>
  tx.agentTrigger.updateMany({ where: { managedSourceKey: sourceKey('clients.reply', accessId) },
    data: { enabled: false, status: 'paused' } })

/** Record a managed fire in the same transaction as the kickoff and its run claim. */
export const recordManagedMailDelivery = async (
  tx: Prisma.TransactionClient,
  input: Source & { dedupeKey: string; payload: Prisma.InputJsonObject; now: Date },
): Promise<{ triggerId: string; triggerDeliveryId: string } | null> => {
  const trigger = await ensureManagedMailTrigger(tx, { ...input,
    endpointId: typeof input.payload.endpointId === 'string' ? input.payload.endpointId : undefined })
  if (trigger.agentId !== input.agentId || !trigger.enabled || trigger.status !== 'active') return null
  const where = { triggerId_dedupeKey: { triggerId: trigger.id, dedupeKey: input.dedupeKey } }
  const written = await tx.agentTriggerDelivery.createMany({
    data: { triggerId: trigger.id, dedupeKey: input.dedupeKey, source: input.source,
      status: 'delivered', deliveredAt: input.now, payload: input.payload },
    skipDuplicates: true,
  })
  if (written.count === 0) return null
  const delivery = await tx.agentTriggerDelivery.findUniqueOrThrow({ where, select: { id: true } })
  await tx.agentTrigger.update({ where: { id: trigger.id }, data: { lastFiredAt: input.now } })
  return { triggerId: trigger.id, triggerDeliveryId: delivery.id }
}
