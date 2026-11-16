import { enqueueQueueJob } from '@nessie/db'
import { isSinglePersonRoom, notificationPreview } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'

/** The person a run acts for: its effective user, else its human actor. */
const actingUserId = (payload: RunExecuteJobPayload): string | null => {
  const actionContext = payload.actorContext?.actionContext
  if (actionContext?.effectiveUserId) {
    return actionContext.effectiveUserId
  }
  return payload.actorContext?.actor?.actorType === 'user'
    ? payload.actorContext.actor.actorId
    : null
}

/**
 * Who a run's answer rings. A live turn rings the person who asked it. A run
 * nobody is waiting on — a reminder, a schedule, a trigger, ticket work, a
 * delegation — rings the person it acts for when they may read the room, and
 * the one person of a one-on-one room. It never fans out to a shared room's
 * members (docs/web-push.md → "Who a run's answer rings"). Every id is a
 * structural fact of the run and its room; the dispatch still rechecks live
 * membership, preferences and entitlement before it sends.
 */
export const replyRecipientUserIds = (
  payload: RunExecuteJobPayload,
  channel: Pick<RunContext['channel'], 'memberUserIds' | 'type'>,
): string[] => {
  const actor = actingUserId(payload)
  if (payload.interactive === true) return actor ? [actor] : []
  // `memberUserIds` is the run context's bounded sole-reader read (at most
  // two rows, loaded for direct messages), so it can say "exactly one person"
  // and nothing else. Whether the acting person may read the room is the
  // dispatch's live membership check, which drops anyone who is not a member.
  const members = channel.memberUserIds ?? []
  const soleMember = isSinglePersonRoom({ type: channel.type ?? '', memberCount: members.length })
    ? members[0]
    : undefined
  return [...new Set([
    ...(actor ? [actor] : []),
    ...(soleMember ? [soleMember] : []),
  ])]
}

/**
 * Queue a run's answer for the people {@link replyRecipientUserIds} names.
 * This intentionally bypasses the normal "members minus author" fan-out: an
 * agent has no user author id, and the requester must not be excluded. The
 * run-scoped idempotency key means a terminalization retry never sends a
 * second notification. The dispatch worker still rechecks live
 * membership, preferences, foreground surface, registered devices, and
 * (for a protected reply) disclosure entitlement before sending. A live turn's
 * job is flagged `interactiveReply`: a reply that landed in a reply thread is
 * also quiet while the requester is on that conversation's main feed.
 * `liveTurnOnly` keeps a notice that only makes sense to someone waiting (an
 * agent reacted to your message) from reaching anyone else.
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
  options: { required?: boolean; liveTurnOnly?: boolean } = {},
): Promise<void> => {
  if (options.liveTurnOnly && payload.interactive !== true) return
  const recipientUserIds = replyRecipientUserIds(payload, context.channel)
  if (recipientUserIds.length === 0) return
  const interactive = payload.interactive === true

  try {
    await enqueueQueueJob(deps.prisma, {
      idempotencyKey: `push:reply:${context.run.id}`,
      payload: {
        authorName: context.agent.name,
        channelId: context.channel.id,
        contentSnippet: notificationPreview(message.content, 140),
        ...(message.contentVisibility ? { contentVisibility: message.contentVisibility } : {}),
        ...(interactive ? { interactiveReply: true as const } : {}),
        mentionUserIds: [],
        messageId: message.id,
        organizationId: context.channel.organizationId,
        recipientUserIds,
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
