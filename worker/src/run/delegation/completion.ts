import type { Prisma } from '@prisma/client'
import type { RunContext } from '../execute/types.js'
import { createDelegationMessage } from './records.js'

/** Runs commit their result and its complete source union with their terminal status. */
export const recordDelegationCompletion = async (
  tx: Prisma.TransactionClient,
  context: RunContext,
  responseText: string,
): Promise<boolean> => {
  if (!context.run.delegationRootRunId && !context.run.delegationInvocationId
    && !context.run.delegationAwaitingResults) return false
  const run = await tx.run.findUnique({
    where: { id: context.run.id }, select: { delegationRootRunId: true, delegationInvocationId: true },
  })
  if (!run?.delegationRootRunId) return false
  const awaiting = await tx.agentDelegation.count({ where: { parentRunId: context.run.id, deliveredAt: null } })
  await createDelegationMessage(tx, {
    basis: context.consumedSources.list(), privateSources: context.consumedSources.privateConversationSources(),
    clientMessageId: `delegation-result:${context.run.id}`, content: responseText,
    organizationId: context.channel.organizationId, threadId: context.run.threadId,
  })
  if (run.delegationInvocationId) await tx.agentDelegation.updateMany({
    where: { id: run.delegationInvocationId, targetRunId: context.run.id, status: { in: ['working', 'awaiting_input'] } },
    data: {
      resultText: responseText,
      resultDisclosureBasis: context.consumedSources.list() as Prisma.InputJsonValue,
      resultPrivateSources: context.consumedSources.privateConversationSources() as Prisma.InputJsonValue,
    },
  })
  // A specialist returns privately through the job; an awaiting coordinator
  // returns after its children. Neither posts a premature final chat answer.
  return Boolean(run.delegationInvocationId) || awaiting > 0
}
