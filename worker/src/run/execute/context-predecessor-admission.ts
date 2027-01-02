import type { PrismaClient } from '@prisma/client'
import type { RunContext } from './types.js'
import type { ContextScope } from '@deep/agent'
import { channelInTeamWhere } from '@nessie/db'
import { ContextDurabilityError, type StoredContextView } from './context-state-store.js'

// Discovery receipts follow the very same predecessor as protected blocks.
// Delegation still limits the run's new reads even when a continuation takes precedence.
export const contextLineage = async (prisma: PrismaClient, context: RunContext,
  run: Pick<RunContext['run'], 'delegationInvocationId' | 'continuationOfRunId' | 'restartOfRunId'> = context.run) => {
  const delegation = run.delegationInvocationId ? await prisma.agentDelegation.findUniqueOrThrow({
    where: { id: run.delegationInvocationId, targetAgentId: context.agent.id,
      organizationId: context.channel.organizationId },
    select: { parentRunId: true, parentRun: { select: { skillPolicySnapshot: true } } },
  }) : null
  const parentId = run.continuationOfRunId ?? run.restartOfRunId ?? delegation?.parentRunId
  return { parentId: parentId === context.run.id ? null : parentId, delegation }
}

/** A manifest principal is provenance; only a persisted, source-authorized shared handover may rebase it. */
export const admitContextPredecessor = async (input: {
  prisma: PrismaClient; sourceRunId: string; successorRunId: string; scope: ContextScope;
  view: StoredContextView; pendingClaim?: boolean;
}): Promise<void> => {
  const { prisma, sourceRunId, successorRunId, scope, view } = input
  if (view.manifest.scope.work !== sourceRunId || view.manifest.scope.team !== scope.team) {
    throw new ContextDurabilityError('Predecessor context belongs to another work or selected team')
  }
  if (view.manifest.scope.principal === scope.principal) return
  const where = { thread: { channel: channelInTeamWhere(scope.team, null) } }
  const rows = await prisma.run.findMany({ where: { ...where, id: { in: [sourceRunId, successorRunId] } },
    include: { agent: true, thread: { include: { channel: true } } } })
  const source = rows.find(row => row.id === sourceRunId)
  const successor = rows.find(row => row.id === successorRunId)
  const checkpoint = await prisma.runCheckpoint.findFirst({ where: {
    runId: sourceRunId, consumedByRunId: successorRunId,
  }, select: { id: true } })
  if (!scope.principal.startsWith('user:')) {
    throw new ContextDurabilityError('Shared work requires a currently entitled human continuation')
  }
  const privateLane = (row: { modelSubscriptionId: string | null; modelSubscriptionEpoch: number | null;
    modelSubscriptionModel: string | null; localInferenceBindingId: string | null;
    localInferenceBindingRevision: number | null; localInferenceHostEpoch: number | null;
    localInferenceHostId: string | null; localInferenceModelDigest: string | null }) =>
    [row.modelSubscriptionId, row.modelSubscriptionEpoch, row.modelSubscriptionModel, row.localInferenceBindingId,
      row.localInferenceBindingRevision, row.localInferenceHostEpoch, row.localInferenceHostId,
      row.localInferenceModelDigest].some(pin => pin !== null)
  const ordinary = (row: NonNullable<typeof source>) => !row.principalUserId
    && !row.goalOwnerKind && !row.goalOwnerId && !row.delegationInvocationId && !row.delegationRootRunId
    && !privateLane(row)
    && row.agent.agentKind === 'shared' && row.agent.visibility === 'team'
    && row.thread.channel?.type === 'standard'
  const bound = successor?.continuationOfRunId === sourceRunId
    || input.pendingClaim && successor?.status === 'pending' && !successor.continuationOfRunId && !!checkpoint
  if (!source || !successor || !bound || !checkpoint || !ordinary(source) || !ordinary(successor)
    || source.agentId !== successor.agentId || source.threadId !== successor.threadId
    || source.replyRootMessageId !== successor.replyRootMessageId
    || source.thread.channel?.organizationId !== successor.thread.channel?.organizationId) {
    throw new ContextDurabilityError('Predecessor context requires its original actor or an authorized shared continuation')
  }
  if (successor.goalBudgetRootRunId && successor.goalBudgetRootRunId !== (source.goalBudgetRootRunId ?? source.id)) {
    throw new ContextDurabilityError('A shared handover requires its exact technical root')
  }
  const rootIds = [...new Set([source.goalBudgetRootRunId ?? source.id,
    successor.goalBudgetRootRunId ?? source.goalBudgetRootRunId ?? source.id])]
  const roots = await prisma.run.findMany({ where: { ...where, id: { in: rootIds } },
    select: { id: true, goalOwnerKind: true, goalOwnerId: true, delegationInvocationId: true,
      delegationRootRunId: true, principalUserId: true, modelSubscriptionId: true, modelSubscriptionEpoch: true,
      modelSubscriptionModel: true, localInferenceBindingId: true, localInferenceBindingRevision: true,
      localInferenceHostEpoch: true, localInferenceHostId: true, localInferenceModelDigest: true } })
  if (roots.length !== rootIds.length || roots.some(root => root.goalOwnerKind || root.goalOwnerId
    || root.delegationInvocationId || root.delegationRootRunId || root.principalUserId
    || privateLane(root))) {
    throw new ContextDurabilityError('A shared handover cannot transfer private root or assignment authority')
  }
}
