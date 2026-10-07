import { admitContextBlock, hashContextContent, type ContextBlock, type ContextScope } from '@deep/agent'
import { loadGoalAssignment, loadInheritedGoalAssignment } from '@nessie/team-admin'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { authorizeContextSources } from './context-source-authority.js'
import { ContextDurabilityError, readContextView, type ContextSourceReceipt } from './context-state-store.js'
import type { ExecutionDependencies, RunContext } from './types.js'

export const runContextScope = (payload: RunExecuteJobPayload, context: RunContext): ContextScope => {
  const userId = payload.actorContext.actionContext.effectiveUserId
    ?? (payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : undefined)
  return { principal: userId ? `user:${userId}`
    : `${payload.actorContext.actor.actorType}:${payload.actorContext.actor.actorId}`,
  team: context.channel.owningTeamId ?? context.channel.teamId, work: context.run.id }
}

/** Recheck the actual owner and every retained revision at every inference boundary. */
export const readRunGoalAssignment = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext, expectedRevision?: number) => {
  if (!context.run.goalOwnerId && context.run.goalBudgetRootRunId) {
    return loadInheritedGoalAssignment(deps.prisma, payload.actorContext, context.run.id, expectedRevision)
  }
  const binding = !context.run.goalOwnerId && context.run.goalBudgetRootRunId
    ? await deps.prisma.run.findUniqueOrThrow({ where: { id: context.run.goalBudgetRootRunId },
      select: { goalOwnerKind: true, goalOwnerId: true, goalRevision: true } }) : context.run
  const { goalOwnerKind, goalOwnerId, goalRevision } = binding
  if (!goalOwnerKind && !goalOwnerId) return null
  if (!goalOwnerId || (goalOwnerKind !== 'outcome_job' && goalOwnerKind !== 'ticket_work')) {
    throw new ContextDurabilityError('Goal assignment owner mapping is incomplete')
  }
  return loadGoalAssignment(deps.prisma, payload.actorContext,
    { kind: goalOwnerKind, id: goalOwnerId }, expectedRevision
      ?? (context.run.goalOwnerId ? goalRevision ?? undefined : undefined))
}

export const goalContextBlocks = (assignment: NonNullable<Awaited<ReturnType<typeof readRunGoalAssignment>>>,
  scope: ContextScope, sources: ContextSourceReceipt[]): ContextBlock[] => assignment.admittedBlocks.map(block => {
  if (hashContextContent(block.bytes) !== block.sha256) throw new ContextDurabilityError('Assignment bytes changed')
  return admitContextBlock({ id: `assignment:${assignment.owner.kind}:${assignment.owner.id}:${block.revision}`,
    kind: block.revision === 1 ? 'assignment' : 'amendment', retention: 'protected', trust: 'user', scope,
    sources: sources.map(receipt => receipt.source), messages: [{ role: 'user', content: block.bytes }] })
})

/** The child keeps actual identity and rechecks sources; parent snapshots grant nothing. */
export const inheritProtectedRunContext = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext) => {
  const delegation = context.run.delegationInvocationId ? await deps.prisma.agentDelegation.findFirstOrThrow({
    where: { id: context.run.delegationInvocationId, targetAgentId: context.agent.id,
      organizationId: context.channel.organizationId }, select: { parentRunId: true } }) : null
  const parentId = context.run.continuationOfRunId ?? context.run.restartOfRunId ?? delegation?.parentRunId
  if (!parentId || parentId === context.run.id) return null
  const inherited = await readContextView(deps.prisma, parentId)
  if (!inherited) throw new ContextDurabilityError('Required parent assignment manifest is unavailable')
  const scope = runContextScope(payload, context)
  if (inherited.manifest.scope.team !== scope.team || inherited.manifest.scope.principal !== scope.principal) {
    throw new ContextDurabilityError('Parent assignment belongs to another actor or selected team')
  }
  await authorizeContextSources(deps, payload, context, inherited.sourceReceipts)
  const keepWorking = !!(context.run.continuationOfRunId || context.run.restartOfRunId)
  const blocks = inherited.manifest.blocks.filter(block => ['request', 'assignment', 'amendment'].includes(block.kind)
    || keepWorking && block.retention !== 'protected' && block.retention !== 'archived')
    .map(block => ({ ...structuredClone(block), scope, evidenceRef: undefined,
      sources: inherited.sourceReceipts.map(receipt => receipt.source) }))
  return { blocks, sourceReceipts: inherited.sourceReceipts }
}
