import { enqueueQueueJob } from '@nessie/db'
import { notificationPreview } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'

const replyRecipientUserId = (payload: RunExecuteJobPayload): string | null => {
  if (payload.interactive !== true) return null
  const actionContext = payload.actorContext?.actionContext
  if (actionContext?.effectiveUserId) {
    return actionContext.effectiveUserId
  }
  return payload.actorContext?.actor?.actorType === 'user'
    ? payload.actorContext.actor.actorId
    : null
}

/**
 * Queue the completion of a live conversational turn for exactly the person
 * who asked it. This intentionally bypasses the normal "members minus author"
 * fan-out: an agent has no user author id, and the requester must not be
 * excluded. The run-scoped idempotency key means a terminalization retry never
 * sends a second notification. The dispatch worker still rechecks live
 * membership, preferences, foreground surface, registered devices, and
 * (for a protected reply) disclosure entitlement before sending. The job is
 * flagged `interactiveReply`: a reply that landed in a reply thread is also
 * quiet while the requester is on that conversation's main feed.
 */
export const enqueueInteractiveReplyPush = async (
  deps: Pick<ExecutionDependencies, 'prisma'>,
  payload: RunExecuteJobPayload,
  context: RunContext,
  message: {
    content: string
    id: string
    /** Restricted replies require a live disclosure check before previewing. */
    contentVisibility?: 'full' | 'generic'
  },
  options: { required?: boolean } = {},
): Promise<void> => {
  const recipientUserId = replyRecipientUserId(payload)
  if (!recipientUserId) return

  try {
    await enqueueQueueJob(deps.prisma, {
      idempotencyKey: `push:reply:${context.run.id}`,
      payload: {
        authorName: context.agent.name,
        channelId: context.channel.id,
        contentSnippet: notificationPreview(message.content, 140),
        ...(message.contentVisibility ? { contentVisibility: message.contentVisibility } : {}),
        interactiveReply: true,
        mentionUserIds: [],
        messageId: message.id,
        organizationId: context.channel.organizationId,
        recipientUserIds: [recipientUserId],
        ...(context.replyRootMessageId ? { rootMessageId: context.replyRootMessageId } : {}),
        threadId: context.run.threadId,
      },
      topic: 'push.dispatch',
    })
  } catch (error) {
    if (options.required) throw error
    // A response is already durable and visible in realtime. Retrying the run
    // just to enqueue a notification could duplicate the reply, so leave the
    // queue failure observable and preserve the completed turn.
    console.error('[push] failed to enqueue interactive agent reply', {
      error,
      messageId: message.id,
      runId: context.run.id,
    })
  }
}
