import type { Prisma } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { admitConversationMessage } from '@nessie/db'

/** The smoke driver selects the agent itself so it can control when execution starts. */
export const recordHandledChatIngress = async (
  tx: Prisma.TransactionClient,
  payload: RunExecuteJobPayload,
  channelId: string,
  content: string,
): Promise<void> => {
  const { actorContext, agentId, messageId, principalUserId, threadId } = payload
  // Persist the completed decision without waking a second orchestrator.
  await tx.queueJob.create({
    data: {
      topic: 'orchestrate.decide',
      idempotencyKey: `orchestrate:${messageId}`,
      status: 'done',
      completedAt: new Date(),
      payload: {
        actorContext, channelId, content, messageId, threadId, role: 'user',
        channelAgents: [{ id: agentId, ...(principalUserId ? { principalUserId } : {}) }],
      },
    },
  })
  const { triggerId, triggerDeliveryId } = await admitConversationMessage(tx, actorContext, {
    agentId, channelId, messageId, threadId, principalUserId,
  })
  await tx.run.update({ where: { id: payload.runId }, data: { triggerId, triggerDeliveryId } })
}
