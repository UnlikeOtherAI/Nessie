import { GenericWorkerAssignmentSchema, type GenericWorkerAssignment } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { RunContext } from './execute/types.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from './inline-worker-policy.js'

/** One assignment owner, for both temporary identities and permitted same-principal lanes. */
export const admitGenericWorkerContext = async (
  prisma: PrismaClient, context: RunContext,
): Promise<GenericWorkerAssignment | null> => {
  if (!context.run.delegationInvocationId) return null
  const record = await prisma.agentDelegation.findUniqueOrThrow({
    where: { id: context.run.delegationInvocationId },
  })
  if (!record.workerAssignment) return null
  const assignment = GenericWorkerAssignmentSchema.parse(record.workerAssignment)
  if (record.targetRunId !== context.run.id || record.targetAgentId !== context.agent.id
    || record.depth !== 1 || record.status === 'cancelled') {
    throw new Error('The worker assignment is no longer active.')
  }
  const model = assignment.model
  if (assignment.executionIdentity === 'same_principal') {
    if (context.agent.id !== assignment.authorityAgentId) throw new Error('Worker principal changed.')
    if (model.lane === 'local' && context.agent.localInferenceBindingId !== model.localBindingId) {
      throw new Error('Worker local model consent changed; no alternate route is allowed.')
    }
    if (model.lane === 'subscription' && context.run.modelSubscriptionId !== model.subscriptionId) {
      throw new Error('Worker personal model binding changed; no alternate route is allowed.')
    }
  } else if (model.lane !== 'cloud') throw new Error('A temporary identity cannot copy personal model consent.')
  Object.assign(context.agent, { model: model.model, provider: model.provider, effort: model.effort })
  Object.assign(context, { workerAssignment: assignment, workerModelSnapshot: model })
  return assignment
}

/** Discovery restriction is not an authorization grant, including for same-identity children. */
export const genericWorkerOperationIds = (
  assignment: GenericWorkerAssignment | null, allowed: ReadonlySet<string>,
): Set<string> => assignment
  ? new Set([...allowed].filter((id) => !INLINE_WORKER_DENIED_TOOL_IDS.has(id))) : new Set(allowed)
