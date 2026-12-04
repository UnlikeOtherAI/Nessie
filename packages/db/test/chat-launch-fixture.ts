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
