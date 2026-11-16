import { readAgentMessageNotice } from '@nessie/schemas'
import { admitContextAgentCore } from './agent-core-admission.js'
import {
  parseAgentId,
  parseRunId,
  type RunCompletionFollowupJobPayload,
} from '@nessie/schemas'
import { LedgerAttributionError } from '@nessie/runtime'

import { settleGoalTurn } from '../outcome-jobs/goal-dispatch.js'
import { enqueueRunMemoryConsolidation } from '../memory-consolidation.js'
import { alertMentionedRecipients, resolveMessageMentionRecipients } from '../mention-alerts.js'
import { markDelegationStepFinished, markRunPlanFinished } from '../plans.js'
import { drainPendingThreadMessagesBestEffort } from '../thread-serialization.js'
import { cleanupTerminalRun } from './terminal-cleanup.js'
import { loadRunContext } from './lifecycle.js'
import { maybeContinueParentWorkflow } from './parent-workflow.js'
import {
  publishAgentStatus,
  publishMessageCreated,
  publishMessageUpdated,
  publishRunUpdated,
  publishTaskUpdated,
  readAnnouncedMentionUserIds,
} from './realtime.js'
import { enqueueInteractiveReplyPush } from './reply-push.js'
import { buildScopes } from './scopes.js'
import type { ExecutionDependencies } from './types.js'
import { publishReactionChanged } from './working-marker.js'
import { prepareCompletionFollowupAuthority } from './completion-followup-authority.js'

const eventKey = (
  payload: RunCompletionFollowupJobPayload,
  organizationId: string,
  channelId: string,
  suffix: string,
): string => [
  'run-completion',
  organizationId,
  channelId,
  payload.source.threadId,
  payload.source.runId,
  suffix,
].join(':')

/** Replayable work whose durable intent committed with the successful answer. */
export const executeRunCompletionFollowup = async (
  deps: ExecutionDependencies,
  payload: RunCompletionFollowupJobPayload,
): Promise<void> => {
  const authority = await prepareCompletionFollowupAuthority(deps, payload.source)
  payload = { ...payload, source: authority.source }
  deps = { ...deps, assertHumanAuthority: authority.assertCurrent }
  const context = await loadRunContext(deps.prisma, payload.source)
  if (!context) {
    throw new Error(`completed run ${payload.source.runId} has no execution context`)
  }
  await admitContextAgentCore(deps.prisma, payload.source, context)
  context.assertHumanAuthority = authority.assertCurrent
  context.uoaAssuranceResolver = deps.uoaAssuranceResolver
  context.humanAuthorityAdmission = deps.humanAuthorityAdmission
  if (payload.delivery.kind === 'message' && payload.delivery.reply) {
    context.replyRootMessageId = payload.delivery.reply.rootMessageId
  }

  const key = (suffix: string): string => eventKey(
    payload,
    context.channel.organizationId,
    context.channel.id,
    suffix,
  )
  const { delivery } = payload
  await authority.assertCurrent()

  if (delivery.kind === 'reaction' || delivery.kind === 'silent') {
    // No message was written, so the only thing owed to a watching client is
    // the end of the stream: without it the thinking bubble never clears.
    await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.done', {
      agentId: parseAgentId(context.agent.id),
      runId: parseRunId(context.run.id),
    }, { idempotencyKey: key('stream-done') })
    // ...and, when the platform marked the message done itself, that mark:
    // written in the run's commit, announced only now that it is durable.
    if (delivery.kind === 'reaction' && delivery.emoji) {
      const reaction = await deps.prisma.messageReaction.findFirst({ where: {
        agentId: context.agent.id,
        emoji: delivery.emoji,
        messageId: delivery.sourceMessageId,
        onBehalfOfUserId: context.run.principalUserId ?? null,
      } })
      if (reaction) {
        await publishReactionChanged(deps.realtimeTransport, context.run.threadId, reaction, 'upsert')
      }
    }
  } else if (delivery.kind === 'watch') {
    await publishMessageUpdated(deps.realtimeTransport, context, {
      content: delivery.content,
      editedAt: new Date(delivery.editedAt),
      messageId: delivery.messageId,
      ...(delivery.restricted ? { restricted: true } : {}),
    }, { idempotencyKey: key('message-updated'), timestamp: payload.completedAt })
    await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.done', {
      agentId: parseAgentId(context.agent.id),
      content: delivery.restricted ? '' : delivery.content,
      messageId: delivery.messageId,
      runId: parseRunId(context.run.id),
      ...(delivery.restricted ? { restricted: true } : {}),
    }, { idempotencyKey: key('stream-done') })
  } else {
    const mentionDeps = { prisma: deps.prisma, realtimeTransport: deps.realtimeTransport,
      personDisplays: deps.personDisplays, uoaAssuranceResolver: deps.uoaAssuranceResolver }
    const mentionTarget = {
      organizationId: context.channel.organizationId,
      channelId: context.channel.id,
      actorContext: payload.source.actorContext,
      threadId: context.run.threadId,
      messageId: delivery.messageId,
      messageCreatedAt: new Date(delivery.createdAt),
      actorUserId: delivery.authoredByOwner
        ? payload.source.actorContext.actionContext.effectiveUserId
          ?? (payload.source.actorContext.actor.actorType === 'user'
            ? payload.source.actorContext.actor.actorId
            : null)
        : null,
      actorAgentId: context.agent.id,
      durableEventKey: key('mention-alert'),
      scopes: buildScopes(context),
    }
    // Resolved before the announcement, so the frame says whom the answer
    // alerts as mentioned. A restricted answer alerts nobody, so its frame
    // names nobody. A failed directory read must not hold the answer back: it
    // is announced naming nobody, and the error is rethrown after the
    // announcement so the redelivery writes the alerts.
    let resolvedMentionUserIds: string[] = []
    let mentionResolutionError: unknown = null
    if (!delivery.restricted) {
      try {
        resolvedMentionUserIds = await resolveMessageMentionRecipients(
          mentionDeps, { ...mentionTarget, content: delivery.content },
        )
      } catch (error) {
        mentionResolutionError = error
      }
    }
    // A redelivery announces what the first attempt announced
    // (`readAnnouncedMentionUserIds`): the keyed publish below refuses a frame
    // that differs from the stored one, and the room's people, or the build
    // that announced first, may have changed since.
    const mentionUserIds = await readAnnouncedMentionUserIds(deps.prisma, key('message-created'))
      ?? resolvedMentionUserIds
    await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.done', {
      agentId: parseAgentId(context.agent.id),
      content: delivery.restricted ? '' : delivery.content,
      ...(!delivery.restricted && delivery.metadata ? { metadata: delivery.metadata } : {}),
      createdAt: delivery.createdAt,
      messageId: delivery.messageId,
      runId: parseRunId(context.run.id),
      ...(delivery.restricted ? { restricted: true } : {}),
      ...(delivery.reply ? { rootMessageId: delivery.reply.rootMessageId } : {}),
    }, { idempotencyKey: key('stream-done') })
    await publishMessageCreated(deps.realtimeTransport, context, {
      authoredByOwner: delivery.authoredByOwner,
      content: readAgentMessageNotice(delivery.metadata) ? '' : delivery.content,
      mentionUserIds,
      messageId: delivery.messageId,
      role: delivery.role,
      ...(delivery.restricted ? { restricted: true } : {}),
      ...(delivery.reply
        ? {
            reply: {
              meta: {
                lastReplyAt: delivery.reply.lastReplyAt
                  ? new Date(delivery.reply.lastReplyAt)
                  : null,
                replyCount: delivery.reply.replyCount,
                replyParticipantIds: delivery.reply.replyParticipantIds,
              },
              rootMessageId: delivery.reply.rootMessageId,
            },
          }
        : {}),
    }, { idempotencyKey: key('message-created'), timestamp: payload.completedAt })

    if (mentionResolutionError) throw mentionResolutionError
    // The alerts go to the people this attempt resolved. On a first delivery
    // that is the list the frame carries; a redelivery writes the same rows
    // again without duplicating them.
    if (resolvedMentionUserIds.length > 0) {
      await authority.assertCurrent()
      await alertMentionedRecipients(mentionDeps, { ...mentionTarget, recipientUserIds: resolvedMentionUserIds })
    }
  }

  await authority.assertCurrent()
  await cleanupTerminalRun(deps.prisma, context.run.id, deps.realtimeTransport, {
    mode: 'required',
  })

  try {
    await authority.assertCurrent()
    if (context.run.personalInferenceSnapshot == null) {
      await enqueueRunMemoryConsolidation(deps.prisma, payload.source)
    }
  } catch (error) {
    // A run without the user/team attribution memory capture requires can
    // never become eligible on replay. Queue/storage failures are transient:
    // let them redeliver this already-durable completion follow-up.
    if (!(error instanceof LedgerAttributionError)) {
      throw error
    }
    console.warn('[worker.memory] skipped run memory consolidation without attribution', {
      error,
      runId: context.run.id,
    })
  }
  await authority.assertCurrent()
  await markRunPlanFinished(deps.prisma, {
    artifacts: { iterations: payload.iterations, toolCallsUsed: payload.toolCallsUsed },
    planId: payload.planId,
    rootStepId: payload.rootStepId,
    success: true,
    summary: payload.responseText.slice(0, 500),
  })
  await authority.assertCurrent()
  await markDelegationStepFinished(deps.prisma, {
    artifacts: {
      iterations: payload.iterations,
      responseText: payload.responseText,
      runId: context.run.id,
      taskId: context.task.id,
    },
    planId: payload.source.parentPlanId,
    planStepId: payload.source.parentPlanStepId,
    success: true,
  })
  await authority.assertCurrent()
  await maybeContinueParentWorkflow(deps, payload.source, {
    output: {
      responseText: payload.responseText,
      runId: context.run.id,
      taskId: context.task.id,
    },
    success: true,
  })

  await authority.assertCurrent()
  await publishRunUpdated(
    deps.realtimeTransport,
    context,
    'completed',
    { idempotencyKey: key('run-updated'), timestamp: payload.completedAt },
  )
  await publishTaskUpdated(
    deps.realtimeTransport,
    buildScopes(context),
    context.task.id,
    'done',
    { idempotencyKey: key('task-updated'), timestamp: payload.completedAt },
  )
  const newerActiveRun = await deps.prisma.run.findFirst({
    select: { id: true },
    where: {
      agentId: context.agent.id,
      createdAt: { gt: context.run.createdAt },
      id: { not: context.run.id },
      status: { in: ['pending', 'running', 'waiting_approval', 'waiting_input'] },
    },
  })
  if (!newerActiveRun) {
    await publishAgentStatus(deps.realtimeTransport, context, {
      currentRunId: context.run.id,
      since: payload.completedAt,
      status: 'idle',
    }, { idempotencyKey: key('agent-idle'), timestamp: payload.completedAt })
  }

  await authority.assertCurrent()
  await drainPendingThreadMessagesBestEffort(deps.prisma, {
    agentId: context.agent.id,
    ...(context.run.principalUserId ? { principalUserId: context.run.principalUserId } : {}),
    threadId: context.run.threadId,
  })
  await authority.assertCurrent()
  await settleGoalTurn(deps.prisma, payload.source, { toolCalls: payload.toolCallsUsed })
  await authority.assertCurrent()
  if (delivery.kind === 'message') {
    await enqueueInteractiveReplyPush(deps, payload.source, context, {
      content: readAgentMessageNotice(delivery.metadata) ? '' : delivery.content,
      contentVisibility: readAgentMessageNotice(delivery.metadata) || delivery.restricted ? 'generic' : 'full',
      id: delivery.messageId,
    }, { required: true })
  } else if (delivery.kind === 'reaction') {
    await enqueueInteractiveReplyPush(deps, payload.source, context, {
      content: 'An agent reacted to your message.',
      contentVisibility: 'full',
      id: delivery.sourceMessageId,
    }, { liveTurnOnly: true, required: true })
  }
}
