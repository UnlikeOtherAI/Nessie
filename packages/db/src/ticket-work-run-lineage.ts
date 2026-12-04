import type { Prisma } from '@prisma/client'
import { DocumentTriggerDeliveryPayloadSchema, TICKET_WORK_LIVE_STATUSES } from '@nessie/schemas'

/** Ticket work normally runs from its own rule. A document rule can wake the exact work named by its delivery. */
export const findTicketWorkRunLineage = async (
  db: Pick<Prisma.TransactionClient, 'agentTicketWork' | 'agentTriggerDelivery'>,
  input: {
    workId: string
    agentId: string
    threadId: string
    organizationId: string
    triggerId?: string | null
    triggerDeliveryId?: string | null
  },
) => {
  const work = await db.agentTicketWork.findFirst({
    where: { id: input.workId, agentId: input.agentId, threadId: input.threadId, organizationId: input.organizationId },
    select: { id: true, goalRevision: true, goalMetadata: true, status: true, taskId: true, triggerId: true,
      trigger: { select: { enabled: true, status: true, retiredAt: true } } },
  })
  if (!work || work.triggerId === input.triggerId) return work
  if (!input.triggerId || !input.triggerDeliveryId || !work.trigger?.enabled || work.trigger.retiredAt
    || work.trigger.status !== 'active' || !(TICKET_WORK_LIVE_STATUSES as readonly string[]).includes(work.status)) {
    return null
  }
  const delivery = await db.agentTriggerDelivery.findFirst({
    where: { id: input.triggerDeliveryId, triggerId: input.triggerId, source: 'document',
      status: { in: ['pending', 'delivered'] }, trigger: { agentId: input.agentId, type: 'document_changed',
        agent: { organizationId: input.organizationId } } },
    select: { payload: true },
  })
  const payload = DocumentTriggerDeliveryPayloadSchema.safeParse(delivery?.payload)
  return payload.success && payload.data.outcome === 'ticket_work'
    && payload.data.workId === work.id && payload.data.threadId === input.threadId
    && payload.data.taskId === work.taskId ? work : null
}
