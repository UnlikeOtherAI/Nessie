import type { Prisma } from '@prisma/client'
import { formatPushCopy } from '../../control/push-notification-copy.js'
import { personUiLanguage } from '../person-ui-language.js'
import type { ConversationReturn } from '../delegation/conversation-return.js'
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
    await enqueueReplyPush(deps.prisma, {
      authorName: context.agent.name, channelId: context.channel.id, organizationId: context.channel.organizationId,
      rootMessageId: context.replyRootMessageId, rootRunId: context.run.id,
      threadId: context.run.threadId, userId: recipientUserId,
    }, message)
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

const enqueueReplyPush = async (
  db: Pick<Prisma.TransactionClient, '$executeRaw'>,
  target: Omit<ConversationReturn, 'agentId' | 'teamId' | 'questionId'>,
  message: { id: string; content: string; contentVisibility?: 'full' | 'generic'; genericBody?: string },
) => {
  await enqueueQueueJob(db, {
    idempotencyKey: `push:reply:${target.rootRunId}`,
    payload: {
      authorName: target.authorName, channelId: target.channelId,
      contentSnippet: message.contentVisibility === 'generic' ? '' : notificationPreview(message.content, 140),
      ...(message.contentVisibility ? { contentVisibility: message.contentVisibility } : {}),
      ...(message.genericBody ? { genericBody: message.genericBody } : {}),
      interactiveReply: true, mentionUserIds: [], messageId: message.id,
      organizationId: target.organizationId, recipientUserIds: [target.userId],
      ...(target.rootMessageId ? { rootMessageId: target.rootMessageId } : {}),
      threadId: target.threadId,
    },
    topic: 'push.dispatch',
  })
}

/** The message and its notification commit together. genericBody also prevents
 * the dispatcher from restoring the model summary for an entitled device. */
export const enqueueReturnPush = async (tx: Prisma.TransactionClient, target: ConversationReturn,
  message: { id: string; content: string }, restricted: boolean) => {
  await enqueueReplyPush(tx, target, restricted
    ? { id: message.id, content: '', contentVisibility: 'generic',
      genericBody: formatPushCopy(await personUiLanguage(tx, target.userId), 'genericReply') }
    : { id: message.id, content: message.content, contentVisibility: 'full' })
}
