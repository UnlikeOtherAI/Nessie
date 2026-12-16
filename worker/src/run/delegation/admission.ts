import { stopConversationReturn } from './stop-return.js'
import { commitReturnStop } from './return-recovery.js'
import { recoveryLineage } from './return-checkpoint.js'
import { cleanupTerminalRun } from '../execute/terminal-cleanup.js'
import { RunFencedError } from '../execute/lifecycle.js'
import { assertReturnDestination, loadConversationReturn, returnAlreadySettled } from './conversation-return.js'
import { prepareDerivedActorHumanAuthority, prepareActorHumanAuthority, QueueRetryAfterError } from '@nessie/runtime'
import { consumeDelegationAuthority, specialistAuthorityUnavailable, type DelegationAuthorityDeps } from './specialist-authority.js'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type RunExecuteJobPayload } from '@nessie/schemas'
import { cancelAgentDelegations } from '@nessie/team-admin'
import {
  assertOutcomeJobSpecialistInvocation, assertPinnedAgentRoutingProfileRoute,
} from '@nessie/team-admin'
import { channelRoomTeamId } from '@nessie/db'
import { revalidateSpecialist } from './dispatch.js'
import {
  assertDelegationLineageReadable, delegationActor, delegationLineage, DelegationReadDenied,
  lockDelegationJob,
} from './records.js'
import { assertDelegationBudget, DelegationStopped } from './budget.js'
import { profileRouteWithinResidency } from './profile-residency.js'

/** The queue may retry transient setup failures, but its last attempt must settle the job. */
export const failDelegationSetup = async (prisma: PrismaClient, runId: string): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const run = await tx.run.findUnique({ where: { id: runId } })
    if (!run?.delegationRootRunId) return
    await lockDelegationJob(tx, run.delegationRootRunId)
    await tx.run.updateMany({ where: { id: runId, status: 'pending' }, data: {
      status: 'failed', finishedAt: new Date(),
    } })
    await tx.task.updateMany({ where: { runId, status: 'inbox' }, data: { status: 'failed' } })
  })
}

/** Approval/checkpoint continuations stay in the same job without inheriting interactive authority. */
export const admitDelegationRun = async (
  prisma: PrismaClient, runId: string, payload?: RunExecuteJobPayload, deps: DelegationAuthorityDeps = {},
): Promise<boolean> => {
  let run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
  if (run.status === 'cancelled') return false
  if (!run.delegationRootRunId && run.continuationOfRunId) {
    const parent = await prisma.run.findUnique({ where: { id: run.continuationOfRunId } })
    if (parent?.delegationRootRunId) run = await prisma.$transaction(async (tx) => {
      await lockDelegationJob(tx, parent.delegationRootRunId!)
      const inherited = await tx.run.update({ where: { id: runId }, data: {
        delegationRootRunId: parent.delegationRootRunId, delegationInvocationId: parent.delegationInvocationId,
        delegationDepth: parent.delegationDepth, outcomeJobId: parent.outcomeJobId,
        outcomeProfileRevisionId: parent.outcomeProfileRevisionId,
        outcomeModelProvider: parent.outcomeModelProvider,
        outcomeModel: parent.outcomeModel,
        goalBudgetRootRunId: parent.goalBudgetRootRunId,
        modelSubscriptionId: parent.modelSubscriptionId,
        modelSubscriptionEpoch: parent.modelSubscriptionEpoch,
        modelFundingVersion: parent.modelFundingVersion,
        modelSubscriptionModel: parent.modelSubscriptionModel,
        localInferenceBindingId: parent.localInferenceBindingId,
        localInferenceBindingRevision: parent.localInferenceBindingRevision,
        localInferenceHostEpoch: parent.localInferenceHostEpoch,
        localInferenceHostId: parent.localInferenceHostId,
        localInferenceModelDigest: parent.localInferenceModelDigest,
        modelContextWindowTokens: parent.modelContextWindowTokens,
      } })
      if (parent.delegationInvocationId) await tx.agentDelegation.updateMany({
        where: {
          id: parent.delegationInvocationId, targetRunId: parent.id,
          status: { in: ['queued', 'working', 'awaiting_input'] },
        }, data: {
        targetRunId: runId, status: 'working',
      } })
      return inherited
    })
  }
  if (!run.delegationRootRunId) return true
  const returning = await loadConversationReturn(prisma, run).catch(error => {
    if (error instanceof DelegationReadDenied) return 'inaccessible' as const
    // A lookup outage has no confirmed destination. Leave it retryable.
    throw new Error('Return admission lookup failed', { cause: error })
  })
  if (returning === 'inaccessible' || (returning && await returnAlreadySettled(prisma, returning.target))) {
    // No further message is permitted, but takeover still needs a fence.
    try {
      await commitReturnStop(prisma, run.delegationRootRunId, run, 'cancelled', 'silent')
      await cleanupTerminalRun(prisma, run.id, deps.realtimeTransport ?? null, { mode: 'best-effort' })
    } catch (error) {
      if (!(error instanceof RunFencedError)) throw error
    }
    return false
  }
  try {
    await assertDelegationBudget(prisma, runId)
    const source = returning?.source ?? await prisma.agentDelegation.findFirstOrThrow({
      where: run.delegationInvocationId ? { id: run.delegationInvocationId } : { rootRunId: run.delegationRootRunId },
      orderBy: { createdAt: 'asc' },
    })
    if (run.delegationInvocationId) {
      // A redelivered suspended queue job must not cancel the newer approved
      // continuation that already owns this invocation.
      if (source.targetRunId !== runId) return false
      if (source.status === 'cancelled' || source.targetAgentId !== run.agentId) {
        throw new Error('This assignment was cancelled or is unavailable.')
      }
      const prepared = await revalidateSpecialist(prisma, source, deps)
      const authority = source.kind !== 'temporary' ? await consumeDelegationAuthority(prisma, source, prepared) : null
      if (source.kind === 'specialist') {
        const jobRoute = source.outcomeJobId ? (await assertOutcomeJobSpecialistInvocation(prisma, {
          actorContext: authority!.actorContext,
          outcomeJobId: source.outcomeJobId, coordinatorAgentId: source.coordinatorAgentId,
          specialistAgentId: source.targetAgentId,
        }, authority!.enlistment)).route : undefined
        const target = !jobRoute ? await prisma.agent.findUniqueOrThrow({
          where: { id: source.targetAgentId }, select: { routingProfileId: true },
        }) : null
        const { channelId } = await prisma.thread.findUniqueOrThrow({
          where: { id: run.threadId }, select: { channelId: true },
        })
        const route = await profileRouteWithinResidency(prisma, {
          agentId: source.targetAgentId, channelId, organizationId: source.organizationId,
          route: jobRoute ?? (target?.routingProfileId && run.outcomeProfileRevisionId
            ? await assertPinnedAgentRoutingProfileRoute(prisma, source.organizationId,
              target.routingProfileId, run.outcomeProfileRevisionId)
            : undefined),
        })
        if ((route?.revisionId ?? null) !== run.outcomeProfileRevisionId
          || (route?.provider ?? null) !== run.outcomeModelProvider
          || (route?.model ?? null) !== run.outcomeModel) {
          throw new Error('The approved model profile for this assignment changed.')
        }
      }
      await assertDelegationLineageReadable(prisma, source, delegationLineage(source), deps)
    }
    // A returning coordinator can inherit private reads made *after* fan-in.
    // Admission and recovery must check the same persisted evidence.
    if (returning) {
      await assertReturnDestination(prisma, source, returning.target, deps)
      const lineage = await recoveryLineage(prisma, run.id)
      if (!lineage) throw new DelegationReadDenied('SPECIALIST_SOURCE_REVOKED')
      await assertDelegationLineageReadable(prisma, source, lineage, deps)
    } else if (run.triggerMessageId) {
      const trigger = await prisma.message.findUniqueOrThrow({
        where: { id: run.triggerMessageId }, include: { basisScopes: true, disclosureSources: true },
      })
      await assertDelegationLineageReadable(prisma, source, {
        basis: trigger.basisScopes, privateSources: trigger.disclosureSources,
      }, deps)
    }
    if (payload && run.id !== run.delegationRootRunId) {
      const thread = await prisma.thread.findUniqueOrThrow({
        where: { id: run.threadId },
        include: { channel: { include: { project: { select: { teamId: true } } } } },
      })
      const actor = delegationActor(AuthorizedActionContextSchema.parse(source.actorContext), {
        agentId: run.agentId, channelId: thread.channelId, organizationId: source.organizationId,
        projectId: thread.channel.projectId, teamId: channelRoomTeamId(thread.channel),
        threadId: thread.id, taskId: payload.taskId,
      })
      // Only an approval minted for the immediately suspended execution may
      // cross this boundary. Its normal one-time proof consumer still decides
      // the exact permitted tool/arguments; original assignment proofs cannot.
      const approval = payload.actorContext.approval
      if (approval?.approvalId && approval.approvalProof && run.continuationOfRunId) {
        const verified = await prisma.approvalRequest.count({ where: {
          id: approval.approvalId, continuationToken: approval.approvalProof,
          runId: run.continuationOfRunId, status: 'approved', organizationId: source.organizationId,
        } })
        if (verified) actor.approval = approval
      }
      const derived = await prepareDerivedActorHumanAuthority(payload.actorContext, actor)
      const admitted = derived.decision.status === 'allowed' ? derived
        : deps.humanAuthority ? await prepareActorHumanAuthority(deps.humanAuthority, actor) : null
      if (admitted && (admitted.decision.status !== 'allowed' || !admitted.actorContext)) {
        if (admitted.decision.status === 'unavailable') {
          throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
        }
        throw new DelegationReadDenied('SPECIALIST_SOURCE_REVOKED')
      }
      if (!admitted && actor.actionContext.uoaIdentity) {
        throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
      }
      // The attempt's authority refresher owns this object. Preserve its reference
      // while replacing routing/approval fields with the exact admitted child.
      const target = payload.actorContext as unknown as Record<string, unknown>
      for (const key of Object.keys(target)) delete target[key]
      Object.assign(target, admitted?.actorContext ?? actor)
      payload.interactive = false
      delete payload.resumedByUserId
      delete payload.batchMessageIds
    }
    return true
  } catch (error) {
    if (specialistAuthorityUnavailable(error)) throw error
    if (returning) {
      if (!(error instanceof DelegationReadDenied || error instanceof DelegationStopped)) throw error
      try {
        await stopConversationReturn(prisma, returning, run, 'cancelled', deps,
          error instanceof DelegationStopped ? { basis: [], privateSources: [] } : undefined)
      } catch (stopError) {
        if (!(stopError instanceof RunFencedError)) throw stopError
      }
      return false
    }
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: run.agentId }, select: { organizationId: true } })
    const organizationId = agent.organizationId
    if (organizationId) await prisma.$transaction((tx) => cancelAgentDelegations(tx, {
      organizationId, cancelledByUserId: null, runId,
    }))
    await prisma.run.updateMany({ where: { id: runId, status: { in: ['pending', 'running'] } }, data: {
      status: 'cancelled', cancelRequestedAt: new Date(), finishedAt: new Date(),
    } })
    if (run.delegationInvocationId) await prisma.agentDelegation.updateMany({
      where: { id: run.delegationInvocationId }, data: {
      status: 'cancelled', error: 'The assignment is unavailable or no longer authorized.', finishedAt: new Date(),
    } })
    return false
  }
}
