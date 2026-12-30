import { returnAssignmentId } from '../delegation/return-eligibility.js'
import { QueueRetryAfterError } from '@nessie/runtime'
import { runClaimableSql, runHasCurrentStartOccurrence } from '@nessie/db'
import { Prisma } from '@prisma/client'
import { kickoffEventAllowsEndedWork } from '@nessie/schemas'
import { revalidateClaimedTicketQuestions } from './ticket-question-kickoff.js'
import { finishWithdrawnQuestionRun } from './ticket-question-claim.js'
import { kickoffMetadata } from '../../control/ticket-work-run.js'
import { ChannelDecisionPolicyError } from '@nessie/team-admin'
import { assertHumanRunScope } from '../human-authority.js'
import type { DeepWaterHandoffRunLocator } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { resolveDeepWaterHandoffMarker, type DeepWaterHandoffMarker } from '../deepwater-handoff-metadata.js'
import type { QueueAttempt } from '../tool-execution-errors.js'
import { admitDelegationRun, failDelegationSetup } from '../delegation/admission.js'
import { cancelUnexecutedRun, commitRunExit, loadRunContext, rememberRunPickup } from './lifecycle.js'
import type { CancellationOptions } from './cancellation-claim.js'
import { finishAgentActivity, publishTerminalStatus } from './terminal-publication.js'
import { drainPendingThreadMessagesBestEffort } from '../thread-serialization.js'
import { persistResolvedReplyAnchor, resolveReplyRootMessageId } from './reply-placement.js'
import { earlierThreadRoot, readOneOnOnePlan } from './one-on-one-plan.js'
import {
  assertPersonalAssistantPresenceRunPlacement,
  PersonalAssistantPresencePlacementError,
} from './personal-assistant-presence-placement.js'
import { revalidateQueuedRunAdmission } from './queued-run-admission.js'
import { admitMemberRules, type MemberRulesDecision } from './member-rules-admission.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { ticketReferenceNeedsWorkKickoff } from '../ticket-reference.js'
import { admitTriggerMessageLineage } from './private-conversation-lineage.js'
import { revalidateChannelPolicyRun } from './channel-policy-admission.js'

// Everything a run job decides before it may claim its run: whether there is
// still a run to execute at all, and where its reply will land.

export const cancelRunBeforeExecution = async (
  deps: ExecutionDependencies,
  context: RunContext,
  options: CancellationOptions = {},
  streamStarted = false,
) => {
  const result = await commitRunExit(deps.prisma, {
    kind: 'refusal', runId: context.run.id, taskId: context.task.id, ...options,
  }, deps.realtimeTransport)
  if (result) {
    const wasRunning = streamStarted || context.recoverFromToken !== undefined
    await publishTerminalStatus(deps, context, 'cancelled', wasRunning)
    if (wasRunning) await finishAgentActivity(deps, context, 'idle')
    await drainPendingThreadMessagesBestEffort(deps.prisma, {
      agentId: context.agent.id, threadId: context.run.threadId,
      ...(context.run.principalUserId ? { principalUserId: context.run.principalUserId } : {}),
    })
  }
  return result
}

const loadTriggerMessage = (deps: ExecutionDependencies, messageId: string) =>
  deps.prisma.message.findUnique({
    where: { id: messageId },
    select: {
      agentId: true,
      channelDecision: true,
      basisScopes: { select: { scopeType: true, scopeId: true } },
      content: true,
      // The origin every `run.stages` offset is measured from.
      createdAt: true,
      disclosureSources: {
        select: { sourceAuthorUserId: true, sourceChannelId: true },
      },
      metadata: true,
      onBehalfOfUserId: true,
      role: true,
      rootMessageId: true,
      thread: { select: { channel: { select: { id: true, visibility: true } } } },
      userId: true,
    },
  })

/** The message that started the run, as the run job reads it. */
export type RunJobTriggerMessage = NonNullable<Awaited<ReturnType<typeof loadTriggerMessage>>>

/** A job that still has a run to execute, with the message it answers. */
export type AdmittedRunJob = {
  context: RunContext
  message: RunJobTriggerMessage
  /** Keep the recovery decision tied to what this job observed at pickup. */
  cancel: (options?: Pick<CancellationOptions, 'claimedUnstarted'>, streamStarted?: boolean) =>
    ReturnType<typeof cancelRunBeforeExecution>
  /** Set when the member's agent hours are closed: the run answers with one line and stops. */
  outsideHours?: Extract<MemberRulesDecision, { kind: 'outside_hours' }>
}

/**
 * Decide whether this job still has a run to execute. `null` means the job is
 * finished without executing anything: the run is terminal, its delegation was
 * refused, its context or trigger message is gone, or it was quietly cancelled
 * because its agent was deleted, its PA owner left, or its queued admission no
 * longer holds.
 */
export const admitRunJob = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  queueAttempt: QueueAttempt,
): Promise<AdmittedRunJob | null> => {
  // Terminal runs need no work. A running run must still reach the fenced
  // claim below: only a stale executor heartbeat permits crash recovery.
  const existingRun = await deps.prisma.run.findUnique({
    where: { id: payload.runId },
    select: { ticketWorkId: true, triggerMessageId: true, status: true, executorToken: true,
      delegationRootRunId: true, delegationInvocationId: true, continuationOfRunId: true },
  })
  if (!existingRun) return null
  if (existingRun.status === 'completed' || existingRun.status === 'failed' || existingRun.status === 'cancelled') {
    console.log(`[worker] Skipping already-${existingRun.status} run ${payload.runId}`)
    return null
  }
  // Avoid authority, funding and handoff work entirely on a live duplicate.
  // This is an optimization only. Each terminal write rechecks under lock.
  const recovery = existingRun.status === 'running' ? { recoverFromToken: existingRun.executorToken } : {}
  rememberRunPickup(payload.runId, recovery)
  if (existingRun.status === 'running') {
    const [silent] = await deps.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM runs WHERE id = ${payload.runId}::uuid AND status = 'running'
        AND executor_token IS NOT DISTINCT FROM ${existingRun.executorToken}::uuid AND ${runClaimableSql('runs')}`)
    if (!silent) {
      if (existingRun.ticketWorkId) queueAttempt.onBusyTicket?.()
      return null
    }
  } else if (existingRun.status !== 'pending') return null
  await assertHumanRunScope(deps.prisma, payload.runId, payload.actorContext)
  if (!await runHasCurrentStartOccurrence(deps.prisma, payload.runId)) {
    await cancelUnexecutedRun(deps.prisma, { runId: payload.runId, taskId: payload.taskId, ...recovery },
      deps.realtimeTransport)
    return null
  }
  await deps.assertHumanAuthority?.()
  if ((existingRun?.delegationRootRunId || existingRun?.continuationOfRunId)
    && !await admitDelegationRun(deps.prisma, payload.runId, payload,
      { humanAuthority: deps.humanAuthorityAdmission, realtimeTransport: deps.realtimeTransport })) return null
  const context = await loadRunContext(deps.prisma, payload).catch(async (error: unknown) => {
    if (existingRun.delegationRootRunId && queueAttempt.attempt >= queueAttempt.maxAttempts
      && !(error instanceof QueueRetryAfterError) && !await returnAssignmentId(deps.prisma, payload.runId)) {
      await failDelegationSetup(deps.prisma, payload.runId)
    }
    throw error
  })
  if (!context) {
    return null
  }
  Object.assign(context, recovery)
  const cancel = (options: CancellationOptions = {}, streamStarted = false) =>
    cancelRunBeforeExecution(deps, context, { ...recovery, ...options }, streamStarted)
  if (existingRun?.status === 'pending' && existingRun.ticketWorkId && existingRun.triggerMessageId === payload.messageId) {
    const result = await deps.prisma.$transaction(tx => revalidateClaimedTicketQuestions(tx, { runId: context.run.id,
      agentId: context.agent.id, threadId: context.run.threadId,
        workId: existingRun.ticketWorkId!, messageId: payload.messageId }))
    if (result === 'cancelled') {
      await finishWithdrawnQuestionRun(deps, context)
      return null
    }
    if (result === 'updated') {
      const refreshed = await deps.prisma.run.findUniqueOrThrow({ where: { id: context.run.id },
        select: { triggerDeliveryId: true } })
      context.run.triggerDeliveryId = refreshed.triggerDeliveryId
    }
  }
  // Run admission for a soft-deleted agent. `DELETE /api/v1/agents/:agentId`
  // cancels everything queued and asks every running loop to stop, but a job
  // already in flight in the queue can still arrive here afterwards — and the
  // agent row deliberately still exists, so nothing else refuses it.
  //
  // Quiet cancellation, like the presence guard below and for the same reason:
  // posting a failure notice would be the deleted agent speaking.
  if (context.agent.deletedAt) {
    await cancel()
    return null
  }
  // A queued PA presence run must not act after its owner leaves the room or
  // is deactivated. This is deliberately a quiet cancellation, not the normal
  // failure path: posting a failure would itself be an unauthorized PA action.
  try {
    await assertPersonalAssistantPresenceRunPlacement(deps.prisma, context, payload.actorContext)
  } catch (error) {
    if (!(error instanceof PersonalAssistantPresencePlacementError)) throw error
    await cancel()
    return null
  }

  const admission = await revalidateQueuedRunAdmission(deps.prisma, context, payload, deps.humanAuthorityAdmission)
  if (admission !== 'admitted') {
    await cancel(admission === 'cancelled' ? {} : { refusedWake: admission })
    return null
  }

  // The member's agent rules: an agent a supervised member may not use does
  // not answer them, quietly, as a deleted agent does not.
  const memberRules = await admitMemberRules(deps.prisma, context, payload, {
    continuationOfRunId: existingRun?.continuationOfRunId ?? null,
    delegationRootRunId: existingRun?.delegationRootRunId ?? null,
  })
  if (memberRules.kind === 'agent_not_allowed') {
    await cancel()
    return null
  }

  const message = await loadTriggerMessage(deps, payload.messageId)
  if (!message) {
    return null
  }
  const kickoff = existingRun?.status === 'pending' && existingRun.ticketWorkId && existingRun.triggerMessageId === payload.messageId
    ? kickoffMetadata(message.metadata) : null
  if (kickoff && kickoff.workId === existingRun?.ticketWorkId
    && (kickoff.events.some(event => event.reason === 'reminder' && event.session)
      || kickoff.events.some(event => !kickoffEventAllowsEndedWork(event)))) {
    context.ticketQuestionWorkId = kickoff.workId
  }
  if (await ticketReferenceNeedsWorkKickoff(deps.prisma, message.metadata, context.run.threadId)) {
    await cancel()
    return null
  }
  if (payload.actorContext.actionContext.purpose === 'channel.policy') {
    await admitTriggerMessageLineage(deps.prisma, context.consumedSources, message)
    try {
      await revalidateChannelPolicyRun(deps.prisma, payload, context)
    } catch (error) {
      if (!(error instanceof ChannelDecisionPolicyError)) throw error
      await cancel()
      return null
    }
  }
  return { context, message, cancel, ...(memberRules.kind === 'outside_hours' ? { outsideHours: memberRules } : {}) }
}

/** Where an admitted run's reply lands, and the DeepWater handoff it may carry. */
export type RunJobPlacement = {
  handoffLocator: DeepWaterHandoffRunLocator | null
  handoffMarker: DeepWaterHandoffMarker
}

/**
 * Resolve the reply anchor (and the DeepWater handoff it may serve) onto the
 * run context and persist it, before any recorder exists: the live thinking
 * surface anchors to it from the first token.
 */
export const resolveRunJobPlacement = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  { context, message }: AdmittedRunJob,
): Promise<RunJobPlacement> => {
  const handoffMarker = resolveDeepWaterHandoffMarker(message.metadata)
  const handoffTeamId =
    payload.actorContext.tenant.teamId ?? payload.actorContext.actionContext.teamId ?? null
  let handoffLocator: DeepWaterHandoffRunLocator | null = null
  if (handoffMarker.kind === 'found' && handoffTeamId) {
    handoffLocator = {
      messageId: payload.messageId,
      organizationId: context.channel.organizationId,
      runId: handoffMarker.runId,
      teamId: handoffTeamId,
      threadId: context.run.threadId,
    }
  }

  context.oneOnOnePlan = readOneOnOnePlan(message.channelDecision, {
    agentId: context.agent.id, principalUserId: context.run.principalUserId,
  })
  // A hidden fan-in prompt is never the destination of a person's reply.
  context.replyRootMessageId = context.conversationReturn
    ? context.conversationReturn.target.rootMessageId
    : resolveReplyRootMessageId(
        { id: payload.messageId, rootMessageId: message.rootMessageId },
        handoffLocator,
        context.run.replyPlacement,
        earlierThreadRoot(context.oneOnOnePlan),
      )
  await persistResolvedReplyAnchor(deps.prisma, context.run.id, context.replyRootMessageId)
  return { handoffLocator, handoffMarker }
}
