import { admitConversationMessage } from '../src/conversation-message-admission.js'
import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

// Persist the consumed ingress job a person’s composer send leaves behind.
export const seedConsumedChatIngress = (
  tx: Pick<Prisma.TransactionClient, 'queueJob'>,
  input: {
    actorContext: AuthorizedActionContext; agentId: string; channelId: string
    messageId: string; threadId: string; principalUserId?: string
  },
) => {
  const { actorContext, agentId, channelId, messageId, threadId, principalUserId } = input
  const idempotencyKey = `orchestrate:${messageId}`
  return tx.queueJob.upsert({
    where: { idempotencyKey }, update: {},
    create: {
      topic: 'orchestrate.decide', status: 'done', idempotencyKey,
      payload: {
        actorContext, channelId, messageId, threadId,
        channelAgents: [{ id: agentId, ...(principalUserId ? { principalUserId } : {}) }],
      },
    },
  })
}

/** Fixtures which bypass dispatch must persist the same occurrence as the worker. */
export const seedAdmittedChat = async (
  tx: Prisma.TransactionClient,
  input: Parameters<typeof seedConsumedChatIngress>[1] & { runId?: string },
) => {
  const ingress = await seedConsumedChatIngress(tx, input)
  const { triggerId, triggerDeliveryId } = await admitConversationMessage(tx, input.actorContext, input)
  const delivery = { triggerId, triggerDeliveryId }
  if (input.runId) await tx.run.update({ where: { id: input.runId }, data: delivery })
  return { ...ingress, delivery }
}
