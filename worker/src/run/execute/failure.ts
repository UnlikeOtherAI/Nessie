import { recoverConversationReturn } from '../delegation/conversation-return.js'
import { publishClientsQuestionDelivery } from '../../control/clients-question-delivery.js'
import { readAgentMessageNotice } from '@nessie/schemas'
import { subscriptionReplacementCard, postSubscriptionReplacementCard } from './subscription-replacement-card.js'
import { resolveRunSubscriptionBinding } from './subscription-binding.js'
import type { Prisma } from '@prisma/client'
import { DEEP_WATER_DELIVERY_PURPOSE, parseAgentId, parseRunId, type RunExecuteJobPayload } from '@nessie/schemas'
import { markDelegationStepFinished, markRunPlanFinished } from '../plans.js'
import { buildScopes } from './scopes.js'
import { updateRunStatus, updateTaskStatus, setAgentStatus, applyRunReplyBookkeeping } from './lifecycle.js'
import { maybeContinueParentWorkflow } from './parent-workflow.js'
import { publishAgentStatus, publishMessageCreated, publishRunUpdated, publishTaskUpdated } from './realtime.js'
import { drainPendingThreadMessagesBestEffort } from '../thread-serialization.js'
import { classifyError, failureNoticeKeyForReason, type FailoverReason } from '../error-classification.js'
import { LocalInferenceDispatchError } from './local-inference-dispatch.js'
import { WorkIdleError } from '../work-idle.js'
import { isInteractiveRun } from './continuation.js'
import { noteSubscriptionFailure } from './subscription-health.js'
import { tellRequesterDeepWaterWakeFailed } from '../../control/deepwater-wake-failure.js'
import type { ExecutionDependencies, RunContext, RunPlanContext } from './types.js'
import { hasInvestigation } from './investigation-receipts.js'
import { createAgentMessage } from './agent-message.js'
import { enqueueInteractiveReplyPush } from './reply-push.js'

/** Control-flow marker: this run posts no terminal message of its own. */
class SkipTerminalMessage extends Error {
  constructor(readonly why: string) {
    super(why)
  }
}

/**
 * A DeepWater wake that could not act for the person who asked, because their
 * sign-in changed (amendments-fable F4): DeepWater's own notice tells them
 * where the research ended, with its report's link, in place of the agent's
 * failure reply. A failure to post it is logged and the agent's reply stands,
 * so the person always hears something.
 */
const tellDeepWaterRequester = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  failureReason: FailoverReason,
): Promise<boolean> => {
  if (
    failureReason !== 'requester_identity'
    || payload.actorContext.actionContext.purpose !== DEEP_WATER_DELIVERY_PURPOSE
  ) {
    return false
  }
  try {
    const outcome = await tellRequesterDeepWaterWakeFailed(
      { prisma: deps.prisma, realtime: deps.realtimeTransport },
      { organizationId: context.channel.organizationId, kickoffMessageId: payload.messageId },
    )
    return outcome === 'told'
  } catch (error) {
    console.error(`[worker] run ${context.run.id}: DeepWater could not tell the requester; the agent's reply stands`, error)
    return false
  }
}

export const handleRunExecutionFailure = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    error: unknown
    planContext: RunPlanContext | null
    streamStarted: boolean
    // Overrides the default "I hit an error…" reply for terminal outcomes that
    // are not crashes — e.g. a budget-cap stop that produced no partial answer,
    // which posts a clear "stopped at the limit" notice instead.
    terminalMessage?: string
    /** Metadata for that terminal message — `runStop` (§6) for a capped run. */
    terminalMessageMetadata?: Record<string, unknown>
  },
): Promise<void> => {
  const selectedEvidence = hasInvestigation(context)
  const messageText = selectedEvidence ? 'The investigation did not complete.' :
    input.error instanceof Error ? input.error.message : 'Run execution failed unexpectedly'
  const failureReason = classifyError(input.error)
  let terminalMessageMetadata = failureReason === 'credits_exhausted'
    ? { ...input.terminalMessageMetadata, orchestrationNotice: {
      kind: 'credits_exhausted', triggerMessageId: payload.messageId,
    } }
    : input.terminalMessageMetadata

  // A run that failed on its owner's personal subscription should degrade the
  // subscription's visible health, so a repeatedly broken provider/model choice
  // is visible on Your settings › Connected accounts › AI plans instead of only in the worker log.
  const modelRefused = await noteSubscriptionFailure(deps, context, { error: input.error, messageText })

  // Every run failure is logged, not only the unattended ones.
  //
  // The interactive path posts "the assistant service encountered an
  // unexpected error […] ask a team owner or admin to check the worker logs" — and then
  // wrote nothing to the worker log, because the only console line here sat in
  // the `SkipTerminalMessage` branch that an interactive run never reaches. The
  // two records it does leave are both database-only with no read route: the
  // `run.failed` task event below, and the queue job's `error_message` from the
  // nack. So the sentence sent the one person who could act on it to the one
  // place guaranteed to be empty, and `unknown` — the classifier's fallthrough
  // bucket, which says nothing about the cause — is the reason it is most often
  // shown.
  console.error(
    `[worker] run ${context.run.id} failed (${failureReason})`,
    {
      agentId: context.agent.id,
      systemSlug: context.agent.systemSlug ?? null,
      threadId: context.run.threadId,
    },
    input.error,
  )

  const fallbackMessageId = `run-error:${context.run.id}`
  let terminalMessageId = fallbackMessageId
  let terminalContent =
    (selectedEvidence ? undefined : input.terminalMessage) ?? (input.error instanceof LocalInferenceDispatchError
      ? input.error.notice : failureNoticeKeyForReason(failureReason))
  if (!input.terminalMessage || selectedEvidence) {
    terminalMessageMetadata = { ...terminalMessageMetadata, agentFailureNotice: {
      key: terminalContent,
      ...(['provider_rejected', 'image_rejected'].includes(failureReason) ? {
        ...(context.agent.provider ? { provider: context.agent.provider } : {}),
        ...(context.agent.model ? { model: context.agent.model } : {}),
      } : {}),
      // "{{agent}} stopped waiting: {{subject}} showed no sign of life for {{count}} minutes."
      ...(!selectedEvidence && input.error instanceof WorkIdleError
        ? { agent: context.agent.name, subject: input.error.subject, minutes: input.error.minutes } : {}),
      ...(!selectedEvidence && input.error instanceof LocalInferenceDispatchError ? input.error.noticeDetail : {}),
    } }
  }
  // A repaired service must have a doorway back to the original request.
  // Reuse the authorized restart path; never change its provider or funding
  // lane here, and never replay unattended or goal-owned work from a chat card.
  if (isInteractiveRun(payload) && !context.run.goalOwnerId && (
    failureReason === 'provider_connection_unavailable' || failureReason === 'billing_configuration'
    || failureReason === 'billing'
  )) {
    terminalMessageMetadata = { ...terminalMessageMetadata,
      runRestart: { restartable: true, runId: context.run.id } }
  }
  let terminalCreatedAt = new Date().toISOString()
  let replyPushMessage: {
    content: string
    contentVisibility: 'full' | 'generic'
    id: string
  } | null = null

  // Only tell somebody who is waiting.
  //
  // An interactive turn has a person on the other end who must not be left
  // hanging, so every terminal path posts. An unattended run — a schedule, an
  // interval, a webhook fire — has nobody waiting, and posting there turns a
  // broken integration into a repeating apology: a 15-minute sweep that cannot
  // reach its provider wrote the same "I could not complete that request" into
  // its own alert channel four times an hour, burying the findings it existed
  // to deliver. The failure is not hidden — the run is `failed`, the Triggers
  // page delivery row now shows that outcome, and the error is logged — it
  // simply stops being announced to a room that did not ask.
  // A DeepWater wake is unattended but owed: the person who asked for the
  // research is waiting for the agent's answer in this thread.
  const announceFailure =
    (
      isInteractiveRun(payload)
      || payload.actorContext.actionContext.purpose === 'agent.peer_delegation'
      || payload.actorContext.actionContext.purpose === DEEP_WATER_DELIVERY_PURPOSE
    )
    && failureReason !== 'private_agent_placement'
    && failureReason !== 'global_agent_placement'

  const deepWaterTold = announceFailure && await tellDeepWaterRequester(deps, payload, context, failureReason)

  try {
    if (context.conversationReturn) {
      await recoverConversationReturn(deps.prisma, context.conversationReturn, {
        humanAuthority: deps.humanAuthorityAdmission,
      })
      throw new SkipTerminalMessage('conversation return handled separately')
    }
    if (!announceFailure) throw new SkipTerminalMessage('nobody was waiting')
    if (deepWaterTold) throw new SkipTerminalMessage('DeepWater told its requester instead')
    const lane = modelRefused ? await resolveRunSubscriptionBinding(deps, context) : null
    const replacement = lane?.kind === 'unavailable'
      ? await subscriptionReplacementCard(deps, payload, context, lane.replacement) : undefined
    if (replacement) {
      replyPushMessage = await postSubscriptionReplacementCard(deps, context, replacement)
      terminalMessageId = replyPushMessage.id
      terminalContent = replyPushMessage.content
      terminalMessageMetadata = undefined
    } else {
    const errorMessage = await createAgentMessage(deps.prisma, context, {
      agentId: context.agent.id,
      content: terminalContent,
      role: 'assistant',
      threadId: context.run.threadId,
      ...(terminalMessageMetadata
        ? { metadata: terminalMessageMetadata as Prisma.InputJsonValue }
        : {}),
      ...(context.replyRootMessageId
        ? { rootMessageId: context.replyRootMessageId }
        : {}),
    })

    terminalMessageId = errorMessage.id
    terminalCreatedAt = errorMessage.createdAt.toISOString()

    const reply = await applyRunReplyBookkeeping(
      deps.prisma,
      context,
      errorMessage.createdAt,
    )

    await publishMessageCreated(deps.realtimeTransport, context, {
      content: readAgentMessageNotice(terminalMessageMetadata) ? '' : errorMessage.content,
      messageId: errorMessage.id,
      role: errorMessage.role,
      ...(reply ? { reply } : {}),
    })
    replyPushMessage = {
      content: readAgentMessageNotice(terminalMessageMetadata) ? '' : errorMessage.content,
      contentVisibility: readAgentMessageNotice(terminalMessageMetadata) || errorMessage.basis.length > 0
        ? 'generic' : 'full',
      id: errorMessage.id,
    }
    }

  } catch (streamError) {
    if (streamError instanceof SkipTerminalMessage) {
      console.warn(
        `[worker] run ${context.run.id} posted no channel message: ${streamError.why}`,
      )
    } else {
      console.error('Failed to persist terminal error message', streamError)
    }
  }

  if (input.streamStarted && !context.conversationReturn) {
    try {
      await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.done', {
        agentId: parseAgentId(context.agent.id),
        content: terminalContent,
        ...(terminalMessageMetadata ? { metadata: terminalMessageMetadata } : {}),
        createdAt: terminalCreatedAt,
        messageId: terminalMessageId,
        ...(context.replyRootMessageId
          ? { rootMessageId: context.replyRootMessageId }
          : {}),
        runId: parseRunId(context.run.id),
      })
    } catch (streamError) {
      console.error('Failed to publish terminal stream event', streamError)
    }
  }

  await updateRunStatus(deps.prisma, context.run.id, 'failed', deps.realtimeTransport)
  await updateTaskStatus(deps.prisma, context.task.id, 'failed')
  if (input.planContext) {
    await markRunPlanFinished(deps.prisma, {
      artifacts: {
        error: messageText,
      },
      planId: input.planContext.planId,
      rootStepId: input.planContext.rootStepId,
      success: false,
      summary: messageText.slice(0, 500),
    })
  }
  await markDelegationStepFinished(deps.prisma, {
    artifacts: {
      error: messageText,
      runId: context.run.id,
      taskId: context.task.id,
    },
    planId: payload.parentPlanId,
    planStepId: payload.parentPlanStepId,
    success: false,
    summary: messageText.slice(0, 500),
  })
  await maybeContinueParentWorkflow(deps, payload, {
    output: {
      error: messageText,
      runId: context.run.id,
      taskId: context.task.id,
    },
    success: false,
    summary: messageText.slice(0, 500),
  })
  await setAgentStatus(deps.prisma, context.agent.id, 'error')
  await publishRunUpdated(deps.realtimeTransport, context, 'failed')
  await publishTaskUpdated(
    deps.realtimeTransport,
    buildScopes(context),
    context.task.id,
    'failed',
  )
  await publishAgentStatus(deps.realtimeTransport, context, {
    currentRunId: context.run.id,
    status: 'error',
  })

  await deps.prisma.taskEvent.create({
    data: {
      eventType: 'run.failed',
      payload: {
        message: messageText,
      },
      taskId: context.task.id,
    },
  })

  await publishClientsQuestionDelivery(deps.prisma, deps.realtimeTransport, context.run.id)
    .catch(() => console.warn('[worker] question delivery notice could not be published'))

  // The failed run releases the (agent, thread) slot: pended messages are
  // delivered as one batched follow-up run (see thread-serialization.ts).
  await drainPendingThreadMessagesBestEffort(deps.prisma, {
    agentId: context.agent.id,
    ...(context.run.principalUserId ? { principalUserId: context.run.principalUserId } : {}),
    threadId: context.run.threadId,
  })
  if (replyPushMessage) {
    await enqueueInteractiveReplyPush(deps, payload, context, replyPushMessage)
  }
}
