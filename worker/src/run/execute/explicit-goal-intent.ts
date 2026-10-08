import type { PrismaClient } from '@prisma/client'
import { isPersonAuthoredMessageMetadata, type RunExecuteJobPayload } from '@nessie/schemas'

/**
 * A Set goal click is a durable fact of the exact human composer message that
 * launched this physical run. Neither message text nor queue payload metadata
 * is a grant. Restart, continuation, delegation and mixed-message drains do
 * not inherit this first-turn setup gate.
 */
export const loadExplicitGoalIntent = async (
  prisma: Pick<PrismaClient, 'message' | 'run'>,
  input: {
    payload: RunExecuteJobPayload
    runId: string
    threadId: string
  },
): Promise<boolean> => {
  const { payload } = input
  if (payload.interactive !== true || payload.actorContext.actor.actorType !== 'user') return false
  if (payload.batchMessageIds?.length && (payload.batchMessageIds.length !== 1
    || payload.batchMessageIds[0] !== payload.messageId)) return false
  const run = await prisma.run.findUnique({ where: { id: input.runId }, select: {
    triggerMessageId: true, continuationOfRunId: true, restartOfRunId: true,
    delegationRootRunId: true, goalOwnerId: true,
  } })
  if (!run || run.triggerMessageId !== payload.messageId || run.continuationOfRunId
    || run.restartOfRunId || run.delegationRootRunId || run.goalOwnerId) return false
  const message = await prisma.message.findUnique({ where: { id: payload.messageId }, select: {
    deletedAt: true, metadata: true, role: true, rootMessageId: true, threadId: true, userId: true,
  } })
  if (!message || message.deletedAt || message.role !== 'user' || message.rootMessageId
    || message.threadId !== input.threadId
    || message.userId !== payload.actorContext.actor.actorId
    || !isPersonAuthoredMessageMetadata(message.metadata)) return false
  return typeof message.metadata === 'object' && message.metadata !== null
    && !Array.isArray(message.metadata)
    && (message.metadata as Record<string, unknown>).explicitGoalIntent === true
}
