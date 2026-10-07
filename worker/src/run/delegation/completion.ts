import type { Prisma } from '@prisma/client'
import { GenericWorkerAssignmentSchema, GenericWorkerResultSchema } from '@nessie/schemas'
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
  const assignment = run.delegationInvocationId ? await tx.agentDelegation.findUnique({
    where: { id: run.delegationInvocationId }, select: { workerAssignment: true, workerResult: true },
  }) : null
  const worker = assignment?.workerAssignment ? GenericWorkerAssignmentSchema.parse(assignment.workerAssignment) : null
  const recorded = assignment?.workerResult && typeof assignment.workerResult === 'object'
    ? assignment.workerResult as Record<string, unknown> : null
  const outcome = worker ? GenericWorkerResultSchema.parse(recorded ? {
    version: recorded.version, state: recorded.state, summary: recorded.summary,
    evidence: recorded.evidence, missingCapabilityIds: recorded.missingCapabilityIds,
  } : { version: 1, state: 'partial', summary: responseText || 'Worker stopped without a verified outcome receipt.', evidence: [] }) : null
  const usage = worker ? await tx.tokenLedgerEvent.findMany({ where: { runId: context.run.id },
    select: { inferenceInvocationId: true, totalTokens: true, inputTokens: true, outputTokens: true,
      providerCostAmount: true, providerCostCurrency: true, estimatedCostAmount: true,
      estimatedCostCurrency: true, billingSource: true } }) : []
  const awaiting = await tx.agentDelegation.count({ where: { parentRunId: context.run.id, deliveredAt: null } })
  await createDelegationMessage(tx, {
    basis: context.consumedSources.list(), privateSources: context.consumedSources.privateConversationSources(),
    clientMessageId: `delegation-result:${context.run.id}`, content: responseText,
    organizationId: context.channel.organizationId, threadId: context.run.threadId,
  })
  if (run.delegationInvocationId) await tx.agentDelegation.updateMany({
    where: { id: run.delegationInvocationId, targetRunId: context.run.id, status: { in: ['working', 'awaiting_input'] } },
    data: {
      resultText: outcome?.summary ?? responseText,
      ...(outcome && worker ? { workerResult: {
        ...outcome, provenance: { assignmentId: run.delegationInvocationId, runId: context.run.id,
          rootRunId: run.delegationRootRunId, model: worker.model },
        usage: JSON.parse(JSON.stringify(usage)) as Prisma.InputJsonValue,
      } as Prisma.InputJsonValue } : {}),
      resultDisclosureBasis: context.consumedSources.list() as Prisma.InputJsonValue,
      resultPrivateSources: context.consumedSources.privateConversationSources() as Prisma.InputJsonValue,
    },
  })
  // A specialist returns privately through the job; an awaiting coordinator
  // returns after its children. Neither posts a premature final chat answer.
  return Boolean(run.delegationInvocationId) || awaiting > 0
}
