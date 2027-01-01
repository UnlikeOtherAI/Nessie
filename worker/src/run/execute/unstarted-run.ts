import { commitRunFailure } from './failure-commit.js'
import type { AgentFailureNoticeKey, RunExecuteJobPayload } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import { finishAgentActivity, publishAfterCommit, publishTerminalStatus } from './terminal-publication.js'
import { applyRunReplyBookkeeping } from './lifecycle.js'
import { publishMessageCreated } from './realtime.js'
import { drainPendingThreadMessagesBestEffort } from '../thread-serialization.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { createAgentMessage } from './agent-message.js'
import { noteModelFailure } from './model-health.js'
import { enqueueInteractiveReplyPush } from './reply-push.js'
import { postSubscriptionReplacementCard, type SubscriptionReplacementCard } from './subscription-replacement-card.js'

type UnstartedRunOptions = {
  replacementCard?: SubscriptionReplacementCard
  beforeTerminalization?: (tx: Prisma.TransactionClient) => Promise<void>
  /** When set, records the model-health alert and `run.failed` class for stall detection. */
  modelFailureReason?: AgentFailureNoticeKey
  /**
   * Server-authored metadata for a terminal notice.  Local-device admission
   * uses this for its single, authorized restart doorway after a host repair;
   * model output never supplies message metadata.
   */
  terminalMessageMetadata?: Prisma.InputJsonValue
}

/**
 * End a run that has no model to run on (an unavailable local, subscription or
 * organisation lane) with the one visible notice naming why. No budget or usage
 * count reaches this.
 */
export const terminalizeUnstartedRun = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  reason: string,
  options: UnstartedRunOptions,
): Promise<void> => {
  if (!await commitRunFailure(deps, payload, context, options.beforeTerminalization)) return
  if (options.modelFailureReason) {
    await noteModelFailure(deps, payload, context, options.modelFailureReason)
  }
  let replyPushMessage: { content: string; contentVisibility: 'generic' | 'full'; id: string } | undefined
  if (!context.conversationReturn) {
    const notice = `⚠️ ${reason} — this request was not run.`
    // Fixed server-authored text that predates retrieval, so its basis is always
    // empty — routed through the chokepoint for uniformity, so no post path can
    // drift out of stamping later.
    if (options.replacementCard) {
      replyPushMessage = await postSubscriptionReplacementCard(deps, context, options.replacementCard)
    } else {
      const noticeMessage = await createAgentMessage(deps.prisma, context, {
        agentId: context.agent.id, content: notice, role: 'assistant', threadId: context.run.threadId,
        ...(context.replyRootMessageId ? { rootMessageId: context.replyRootMessageId } : {}),
        ...(options.terminalMessageMetadata === undefined ? {} : { metadata: options.terminalMessageMetadata }),
      })
      const reply = await applyRunReplyBookkeeping(deps.prisma, context, noticeMessage.createdAt)
      await publishAfterCommit(context.run.id, () => publishMessageCreated(deps.realtimeTransport, context, {
        content: noticeMessage.content, messageId: noticeMessage.id, role: noticeMessage.role,
        ...(reply ? { reply } : {}),
      }))
      replyPushMessage = { content: noticeMessage.content,
        contentVisibility: noticeMessage.basis.length > 0 ? 'generic' : 'full', id: noticeMessage.id }
    }
  }
  // A conversation return owns a durable, keyed stream completion.
  await publishTerminalStatus(deps, context, 'failed',
    !context.conversationReturn && context.recoverFromToken !== undefined)
  await finishAgentActivity(deps, context, 'idle', false)
  if (options.modelFailureReason) {
    await deps.prisma.taskEvent.create({
      data: {
        eventType: 'run.failed',
        payload: {
          message: context.conversationReturn ? options.modelFailureReason : reason,
          reason: options.modelFailureReason,
        },
        taskId: context.task.id,
      },
    })
  }
  // The run never claimed the model but still held the (agent,
  // thread) slot: release any pended messages as one batched follow-up.
  await drainPendingThreadMessagesBestEffort(deps.prisma, {
    agentId: context.agent.id,
    ...(context.run.principalUserId ? { principalUserId: context.run.principalUserId } : {}),
    threadId: context.run.threadId,
  })
  if (replyPushMessage) await enqueueInteractiveReplyPush(deps, payload, context, replyPushMessage)
  console.warn(`[worker] run ${context.run.id} was not started: ${reason}`)
}
