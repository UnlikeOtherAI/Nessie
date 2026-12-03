import type { Prisma } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'

/** The smoke driver selects the agent itself so it can control when execution starts. */
export const recordHandledChatIngress = async (
  tx: Pick<Prisma.TransactionClient, 'queueJob'>,
  payload: RunExecuteJobPayload,
  channelId: string,
  content: string,
): Promise<void> => {
  const { actorContext, agentId, messageId, threadId } = payload
  // Persist the completed decision without waking a second orchestrator.
  await tx.queueJob.create({
    data: {
      topic: 'orchestrate.decide',
      idempotencyKey: `orchestrate:${messageId}`,
      status: 'done',
      completedAt: new Date(),
      payload: {
        actorContext, channelId, content, messageId, threadId, role: 'user',
        channelAgents: [{ id: agentId }],
      },
    },
  })
}
