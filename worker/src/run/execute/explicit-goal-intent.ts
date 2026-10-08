import type { PrismaClient } from '@prisma/client'
import { isPersonAuthoredMessageMetadata, type RunExecuteJobPayload } from '@nessie/schemas'

/**
 * A Set goal click is a durable fact of the exact human composer message that
 * launched this physical run. Neither message text nor queue payload metadata
 * is a grant. An ambiguous replay must stop before inference, not silently
 * turn the person's explicit setup request into ordinary work.
 */
export class ExplicitGoalIntentAdmissionError extends Error {
  constructor() {
    super('Set goal could not be safely attached to this turn. Please send it again from Set goal.')
    this.name = 'ExplicitGoalIntentAdmissionError'
  }
}

export const loadExplicitGoalIntent = async (
  prisma: Pick<PrismaClient, 'message' | 'run'>,
  input: {
    payload: RunExecuteJobPayload
    runId: string
    threadId: string
  },
): Promise<boolean> => {
  const { payload } = input
  const message = await prisma.message.findUnique({ where: { id: payload.messageId }, select: {
    deletedAt: true, metadata: true, role: true, rootMessageId: true, threadId: true, userId: true,
  } })
  const marked = typeof message?.metadata === 'object' && message.metadata !== null
    && !Array.isArray(message.metadata)
    && (message.metadata as Record<string, unknown>).explicitGoalIntent === true
  if (!marked) {
    // A pending drain names its last message as the trigger. An earlier Set
    // goal press in the same batch must not disappear behind a later ordinary
    // human message and silently authorize ordinary research.
    if (payload.batchMessageIds && payload.batchMessageIds.length > 1) {
      const batched = await prisma.message.findMany({
        where: { id: { in: payload.batchMessageIds } },
        select: { metadata: true, role: true },
      })
      if (batched.some((entry) => entry.role === 'user'
        && isPersonAuthoredMessageMetadata(entry.metadata)
        && typeof entry.metadata === 'object' && entry.metadata !== null
        && !Array.isArray(entry.metadata)
        && (entry.metadata as Record<string, unknown>).explicitGoalIntent === true)) {
        throw new ExplicitGoalIntentAdmissionError()
      }
    }
    return false
  }
  if (!message) throw new ExplicitGoalIntentAdmissionError()
  // The marker has authority only when it was stamped by the authenticated
  // human message creation path. A client or queue payload cannot mint it.
  if (!isPersonAuthoredMessageMetadata(message.metadata) || message.role !== 'user') return false
  if (message.deletedAt || message.rootMessageId) throw new ExplicitGoalIntentAdmissionError()
  const run = await prisma.run.findUnique({ where: { id: input.runId }, select: {
    triggerMessageId: true, continuationOfRunId: true, restartOfRunId: true,
    delegationRootRunId: true, goalOwnerId: true,
  } })
  if (!run) throw new ExplicitGoalIntentAdmissionError()
  // A bound continuation or helper is already under the canonical Goal owner
  // admission; this first-turn marker grants it nothing. That service checks
  // the current owner, source and budget rather than this historical click.
  if (run.goalOwnerId) return false
  if (payload.interactive !== true || payload.actorContext.actor.actorType !== 'user'
    || message.threadId !== input.threadId || message.userId !== payload.actorContext.actor.actorId
    || (payload.batchMessageIds?.length && (payload.batchMessageIds.length !== 1
      || payload.batchMessageIds[0] !== payload.messageId))) throw new ExplicitGoalIntentAdmissionError()
  if (run.triggerMessageId !== payload.messageId || run.continuationOfRunId
    || run.restartOfRunId || run.delegationRootRunId) throw new ExplicitGoalIntentAdmissionError()
  return true
}
