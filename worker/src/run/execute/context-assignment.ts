import { admitContextInvestigations, blockInvestigationMap } from './context-investigations.js'
import { admitContextBlock, hashContextContent, hashJsonValue, type ContextBlock, type ContextScope } from '@deep/agent'
import { loadGoalAssignment, loadInheritedGoalAssignment } from '@nessie/team-admin'
import { CLIENTS_REPLY_PURPOSE, type RunExecuteJobPayload } from '@nessie/schemas'
import { admitContextPredecessor } from './context-predecessor-admission.js'
import { goalRevisionReceipt } from './context-goal-archive.js'
import { authorizeContextSources } from './context-source-authority.js'
import { receiptsForContextBlocks } from './context-source-dependencies.js'
import { ContextDurabilityError, readContextView, type ContextSourceReceipt, type StoredContextView } from './context-state-store.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { admitsFreshQuestionRecoveryContext } from '../../control/clients-question-recovery-proof.js'

export const runContextScope = (payload: RunExecuteJobPayload, context: RunContext): ContextScope => {
  const userId = payload.actorContext.actionContext.effectiveUserId
    ?? (payload.actorContext.actor.actorType === 'user' ? payload.actorContext.actor.actorId : undefined)
  return { principal: userId ? `user:${userId}`
    : `${payload.actorContext.actor.actorType}:${payload.actorContext.actor.actorId}`,
  team: context.channel.owningTeamId ?? context.channel.teamId, work: context.run.id }
}

/** Recheck the actual owner and each active admitted revision at every inference boundary. */
export const readRunGoalAssignment = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext, expectedRevision?: number) => {
  let refreshedBinding: Pick<RunContext['run'], 'goalOwnerKind' | 'goalOwnerId' | 'goalRevision' | 'outcomeJobId'>
    | undefined
  if (!context.run.goalOwnerId && context.run.goalBudgetRootRunId) {
    const root = await deps.prisma.run.findUniqueOrThrow({ where: { id: context.run.goalBudgetRootRunId },
      select: { goalOwnerKind: true, goalOwnerId: true, goalRevision: true, outcomeJobId: true } })
    // A shared technical envelope does not activate Goal mode or create owner authority.
    if (!root.goalOwnerKind && !root.goalOwnerId) return null
    if (context.run.goalBudgetRootRunId !== context.run.id) {
      return loadInheritedGoalAssignment(deps.prisma, payload.actorContext, context.run.id,
        expectedRevision, deps.humanAuthorityAdmission)
    }
    // A person can attach a Goal to this root after the worker loads its run.
    refreshedBinding = root
  }
  const { goalOwnerKind, goalOwnerId, goalRevision } = refreshedBinding ?? context.run
  if (!goalOwnerKind && !goalOwnerId) return null
  if (!goalOwnerId || (goalOwnerKind !== 'outcome_job' && goalOwnerKind !== 'ticket_work')) {
    throw new ContextDurabilityError('Goal assignment owner mapping is incomplete')
  }
  const assignment = await loadGoalAssignment(deps.prisma, payload.actorContext,
    { kind: goalOwnerKind, id: goalOwnerId }, expectedRevision ?? goalRevision ?? undefined)
  if (refreshedBinding) {
    if (assignment.budgetRootRunId !== context.run.id) {
      throw new ContextDurabilityError('Goal assignment belongs to another budget root')
    }
    Object.assign(context.run, refreshedBinding)
  }
  return assignment
}

export const goalContextBlocks = (assignment: NonNullable<Awaited<ReturnType<typeof readRunGoalAssignment>>>,
  scope: ContextScope): ContextBlock[] => assignment.admittedBlocks.map(block => {
  if (hashContextContent(block.bytes) !== block.sha256) throw new ContextDurabilityError('Assignment bytes changed')
  return admitContextBlock({ id: `assignment:${assignment.owner.kind}:${assignment.owner.id}:${block.revision}`,
    kind: block.revision === 1 ? 'assignment' : 'amendment', retention: 'protected', trust: 'user', scope,
    sources: [goalRevisionReceipt(assignment.owner, block).source], messages: [{ role: 'user', content: block.bytes }] })
})

/** One selection policy for continuation admission and inherited assignment assembly. */
export const carriedRunContextBlocks = (view: StoredContextView, keepWorking: boolean): ContextBlock[] =>
  view.manifest.blocks.filter(block => ['request', 'assignment', 'amendment'].includes(block.kind)
    || keepWorking && block.retention !== 'protected' && block.retention !== 'archived')

/** A local-host refusal precedes execution, so there is no working manifest to inherit. */
const isUnstartedLocalRestart = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext, parentId: string): Promise<boolean> => {
  if (context.run.restartOfRunId !== parentId || context.run.continuationOfRunId
    || context.run.delegationInvocationId || !payload.messageId) return false
  const parent = await deps.prisma.run.findUnique({ where: { id: parentId }, select: {
    agentId: true, threadId: true, triggerMessageId: true, status: true, startedAt: true,
    contextViewRevision: true, goalOwnerId: true, goalBudgetRootRunId: true,
    delegationInvocationId: true, delegationRootRunId: true, continuationOfRunId: true,
    checkpoint: { select: { id: true } },
    _count: { select: { toolCalls: true, toolEffects: true } },
  } })
  if (!parent || parent.agentId !== context.agent.id || parent.threadId !== context.run.threadId
    || parent.triggerMessageId !== payload.messageId || parent.status !== 'failed'
    || parent.startedAt || parent.contextViewRevision !== 0 || parent.goalOwnerId
    || parent.goalBudgetRootRunId || parent.delegationInvocationId || parent.delegationRootRunId
    || parent.continuationOfRunId || parent.checkpoint || parent._count.toolCalls || parent._count.toolEffects) {
    return false
  }
  if (await deps.prisma.localInferenceAttempt.count({ where: { runId: parentId } })) return false
  // This typed doorway is authored only by the local funding-admission refusal.
  // Never infer pre-admission from the notice's natural-language content.
  return !!await deps.prisma.message.findFirst({ where: {
    agentId: context.agent.id, threadId: context.run.threadId, role: 'assistant', userId: null,
    AND: [
      { metadata: { path: ['runRestart', 'runId'], equals: parentId } },
      { metadata: { path: ['runRestart', 'restartable'], equals: true } },
    ],
  }, select: { id: true } })
}

/** The child keeps actual identity and rechecks sources; parent snapshots grant nothing. */
export const inheritProtectedRunContext = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext,
  activeGoal?: NonNullable<Awaited<ReturnType<typeof readRunGoalAssignment>>> | null) => {
  const delegation = context.run.delegationInvocationId ? await deps.prisma.agentDelegation.findFirstOrThrow({
    where: { id: context.run.delegationInvocationId, targetAgentId: context.agent.id,
      organizationId: context.channel.organizationId }, select: { parentRunId: true } }) : null
  const parentId = context.run.continuationOfRunId ?? context.run.restartOfRunId ?? delegation?.parentRunId
  if (!parentId || parentId === context.run.id) return null
  const inherited = await readContextView(deps.prisma, parentId)
  if (!inherited) {
    if (!activeGoal && payload.actorContext?.actionContext.purpose === CLIENTS_REPLY_PURPOSE
      && await admitsFreshQuestionRecoveryContext(deps.prisma, payload, {
      runId: context.run.id, agentId: context.agent.id, threadId: context.run.threadId,
      organizationId: context.channel.organizationId, parentRunId: parentId,
    }, { humanAuthority: deps.humanAuthorityAdmission, assuranceResolver: deps.uoaAssuranceResolver })) return null
    if (await isUnstartedLocalRestart(deps, payload, context, parentId)) return null
    throw new ContextDurabilityError('Required parent assignment manifest is unavailable')
  }
  const scope = runContextScope(payload, context)
  await admitContextPredecessor({ prisma: deps.prisma, sourceRunId: parentId,
    successorRunId: context.run.id, scope, view: inherited })
  const keepWorking = !!(context.run.continuationOfRunId || context.run.restartOfRunId)
  const activeGoalIds = activeGoal ? new Set(goalContextBlocks(activeGoal, scope).map(block => block.id)) : null
  const blocks = carriedRunContextBlocks(inherited, keepWorking)
    // Reconcile only in this new physical manifest. Earlier protected revisions
    // remain immutable in the owner archive and their source run's evidence.
    .filter(block => !activeGoalIds || !block.id.startsWith('assignment:') || activeGoalIds.has(block.id))
    .map(block => ({ ...structuredClone(block), scope, evidenceRef: undefined,
      sources: receiptsForContextBlocks(inherited, [block]).map(receipt => receipt.source) }))
  const sourceReceipts = receiptsForContextBlocks(inherited, blocks)
  await authorizeContextSources(deps, payload, context, sourceReceipts)
  await admitContextInvestigations(deps, payload, context, inherited, blocks)
  // Blocks lose their evidenceRef above; the work log keeps each receipt's own
  // run and evidence id, which the predecessor-chain reader resolves. A
  // delegated child starts its own log.
  return { blocks, sourceReceipts, investigations: blockInvestigationMap(inherited, blocks),
    ...(keepWorking && inherited.work ? { work: inherited.work } : {}) }
}

/** Frozen admitted source instructions, not a reload of mutable agent/document settings. */
export const goalAttachedInstructionContext = async (deps: ExecutionDependencies,
  payload: RunExecuteJobPayload, context: RunContext,
  assignment: NonNullable<Awaited<ReturnType<typeof readRunGoalAssignment>>>, scope: ContextScope,
  admittingSourceRunId?: string) => {
  const blocks: ContextBlock[] = []
  const receipts = new Map<string, ContextSourceReceipt>()
  const runIds = new Set(assignment.admittedBlocks.map(block => block.sourceLineage.sourceRunId).filter(Boolean))
  for (const runId of runIds) {
    const source = await readContextView(deps.prisma, runId!)
    // The initial root view admits its current instructions together with the Goal.
    if (!source && runId === admittingSourceRunId) continue
    if (!source) throw new ContextDurabilityError('The assignment’s admitted source instructions are unavailable')
    if (source.manifest.scope.team !== scope.team || source.manifest.scope.principal !== scope.principal) {
      throw new ContextDurabilityError('Assignment instruction source belongs to another selected team or actor')
    }
    const prefix = `assignment-instructions:${assignment.owner.id}:${runId}:`
    const frozen = source.manifest.blocks.filter(block => block.id.startsWith(prefix))
    const originals = source.manifest.blocks.filter(block => block.kind === 'instructions'
      && block.retention === 'protected' && !block.id.startsWith('assignment-instructions:'))
    const selected = frozen.length ? frozen : originals
    const attachedReceipts = receiptsForContextBlocks(source, selected)
    await authorizeContextSources(deps, payload, context, attachedReceipts)
    await admitContextInvestigations(deps, payload, context, source, selected)
    for (const receipt of attachedReceipts) receipts.set(hashJsonValue(receipt), receipt)
    for (const block of selected) {
      blocks.push({ ...structuredClone(block), scope, evidenceRef: undefined,
        id: frozen.length ? block.id : `${prefix}${block.id}` })
    }
  }
  return { blocks, sourceReceipts: [...receipts.values()] }
}
