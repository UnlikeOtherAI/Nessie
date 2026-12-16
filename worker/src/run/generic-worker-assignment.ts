import { overlayPrivateBuiltInModelChoice } from './execute/private-builtin-choice.js'
import { AuthorizedActionContextSchema, GenericWorkerAssignmentSchema, type GenericWorkerAssignment } from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'
import { assertOutcomeJobLeadInvocation } from '@nessie/team-admin'
import { delegationViewerActor, DelegationReadDenied } from './delegation/records.js'
import type { RunContext } from './execute/types.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from './inline-worker-policy.js'

/** A named specialist may use its first helper; a generic helper cannot branch again. */
export const assertGenericWorkerParent = async (
  prisma: PrismaClient | Prisma.TransactionClient, runId: string,
) => {
  const parent = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
  if (!parent.delegationInvocationId) return parent
  const assignment = await prisma.agentDelegation.findUniqueOrThrow({
    where: { id: parent.delegationInvocationId },
  })
  const namedSpecialist = assignment.kind === 'specialist' && (assignment.relationshipId || assignment.outcomeJobId)
  if (assignment.workerAssignment || !((namedSpecialist)
      || (assignment.kind === 'lead' && assignment.outcomeJobId))
    || !assignment.targetRunId || assignment.targetAgentId !== parent.agentId
    || assignment.rootRunId !== parent.delegationRootRunId || assignment.status === 'cancelled') {
    throw new DelegationReadDenied('Nested generic workers are disabled. Return needs_capability or remaining work to your parent.')
  }
  const current = await prisma.run.findUniqueOrThrow({ where: { id: assignment.targetRunId } })
  if (current.delegationInvocationId !== assignment.id || current.agentId !== parent.agentId
    || current.delegationRootRunId !== parent.delegationRootRunId
    || current.delegationDepth !== parent.delegationDepth || current.cancelRequestedAt || current.status === 'cancelled') {
    throw new DelegationReadDenied('The named specialist parent lineage is no longer active.')
  }
  if (assignment.kind === 'lead') await assertOutcomeJobLeadInvocation(prisma, {
    actorContext: delegationViewerActor(AuthorizedActionContextSchema.parse(assignment.actorContext)),
    outcomeJobId: assignment.outcomeJobId!, coordinatorAgentId: assignment.coordinatorAgentId,
    managerAgentId: assignment.targetAgentId,
  })
  return parent
}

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
    || record.status === 'cancelled') {
    throw new Error('The worker assignment is no longer active.')
  }
  const parent = await assertGenericWorkerParent(prisma, record.parentRunId)
  if (record.depth !== parent.delegationDepth + 1
    || record.rootRunId !== (parent.delegationRootRunId ?? parent.id)) {
    throw new Error('The worker assignment depth or root changed.')
  }
  const model = assignment.model
  if (assignment.executionIdentity === 'same_principal') {
    if (context.agent.id !== assignment.authorityAgentId) throw new Error('Worker principal changed.')
    if (model.lane === 'local' && context.agent.systemManaged) {
      await overlayPrivateBuiltInModelChoice({ prisma }, context)
    }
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
