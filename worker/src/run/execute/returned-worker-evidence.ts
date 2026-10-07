import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'
import { revalidateCompletedDelegationResult } from '../delegation/dispatch.js'
import { assertDelegationLineageReadable, delegationLineage } from '../delegation/records.js'
import { ContextDurabilityError, readContextEvidence, type ContextSourceReceipt } from './context-state-store.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'

/** A parent can expand only exact platform references from its own returned assignment. */
export const readReturnedWorkerEvidence = async (input: {
  deps: ExecutionDependencies; payload: RunExecuteJobPayload; context: RunContext;
  assignmentId: string; evidenceId: string;
  authorize: (receipts: ContextSourceReceipt[]) => Promise<void>
}): Promise<unknown> => {
  const { deps, payload, context } = input
  const assignment = await deps.prisma.agentDelegation.findUnique({ where: { id: input.assignmentId } })
  const rootId = context.run.goalBudgetRootRunId ?? context.run.delegationRootRunId ?? context.run.id
  if (!assignment || !assignment.workerAssignment || !assignment.workerResult || !assignment.deliveredAt
    || assignment.organizationId !== payload.actorContext.tenant.organizationId
    || assignment.rootRunId !== rootId || assignment.coordinatorAgentId !== context.agent.id
    || context.run.delegationInvocationId) throw new ContextDurabilityError('Returned worker evidence is unavailable')
  const original = AuthorizedActionContextSchema.parse(assignment.actorContext)
  const requestingUser = effectiveUserIdOfActor(original)
  if (!requestingUser || requestingUser !== effectiveUserIdOfActor(payload.actorContext)
    || !original.tenant.teamId || original.tenant.teamId !== payload.actorContext.tenant.teamId) {
    throw new ContextDurabilityError('Returned worker evidence principal or selected team changed')
  }
  const receipt = assignment.workerResult as { retainedEvidence?: Array<{
    evidenceId: string; runId: string; contextKey: string
  }> }
  const ref = receipt.retainedEvidence?.find(row => row.evidenceId === input.evidenceId)
  if (!ref || ref.runId !== assignment.targetRunId) {
    throw new ContextDurabilityError('Evidence was not returned by this worker assignment')
  }
  await revalidateCompletedDelegationResult(deps.prisma, assignment)
  await assertDelegationLineageReadable(deps.prisma, assignment, delegationLineage(assignment, true))
  return readContextEvidence({ prisma: deps.prisma, runId: ref.runId, contextKey: ref.contextKey,
    evidenceId: ref.evidenceId, authorize: input.authorize })
}
