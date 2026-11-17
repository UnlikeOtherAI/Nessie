import { readWorkerMentionPeople } from './mention-people.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  createMentionUserAlerts,
  followReplyThread,
  resolveMessageMentions,
  type PgRealtimeTransport,
} from '@nessie/runtime'
import {
  parseAgentId,
  parseChannelId,
  parseThreadId,
  parseUserId,
  PushDispatchJobPayloadSchema,
  type WsScope,
} from '@nessie/schemas'

/**
 * Agent-authored mention alerts (#246): an agent (or a personal assistant
 * posting as its owner) who @mentions a user creates the exact same durable
 * `mention` UserAlert rows a human author would, plus the per-recipient
 * `alert.created` realtime fan-out and the mention-framed push.
 *
 * Fully best-effort: the message is already created when this runs, so a
 * failure here is logged and swallowed — alerts must never break delivery.
 */
type AlertDeps = {
  prisma: PrismaClient
  personDisplays?: LivePersonDisplayResolver
  uoaAssuranceResolver?: UoaAssuranceResolver
  realtimeTransport: Pick<PgRealtimeTransport, 'publishWs'>
}

type AlertTarget = {
  organizationId: string
  actorContext?: AuthorizedActionContext
  channelId: string
  threadId: string
  messageId: string
  messageCreatedAt: Date
  actorUserId?: string | null
  actorAgentId?: string | null
  scopes: WsScope[]
  /** Required replay mode for a durable completion follow-up. */
  durableEventKey?: string
}

/**
 * Durable `mention` alerts for an explicit recipient list, plus reply-thread
 * follow and the per-recipient `alert.created` fan-out.
 *
 * Extracted so two callers share one implementation: mentions parsed out of a
 * message's content, and an agent card naming exactly who it is asking. The
 * card path must not go through content parsing — who may answer a card is a
 * structural fact the agent stated, never something to rediscover by looking
 * for an "@" in prose.
 *
 * Best-effort throughout: the message already exists when this runs, so a
 * failure here is logged and swallowed rather than breaking delivery.
 */
const alertRecipients = async (
  deps: AlertDeps,
  target: AlertTarget,
  recipientUserIds: string[],
): Promise<void> => {
  let alertedUserIds: string[]
  let rootMessageId: string | null = null
  try {
    alertedUserIds = await createMentionUserAlerts(deps.prisma, {
      organizationId: target.organizationId,
      messageId: target.messageId,
      threadId: target.threadId,
      channelId: target.channelId,
      actorUserId: target.actorUserId ?? null,
      actorAgentId: target.actorAgentId ?? null,
      mentionedUserIds: recipientUserIds,
      ...(target.durableEventKey ? { eventKey: target.durableEventKey } : {}),
    })
    // Agent replies use the same durable participation model as human
    // messages. Alert state is separate attention state, never the source of
    // truth for whether a conversation belongs in Threads.
    const message = await deps.prisma.message.findUnique({
      where: { id: target.messageId },
      select: { rootMessageId: true },
    })
    rootMessageId = message?.rootMessageId ?? null
    if (message) {
      await followReplyThread(deps.prisma, {
        rootMessageId: message.rootMessageId ?? target.messageId,
        userIds: recipientUserIds,
      })
    }
  } catch (error) {
    if (target.durableEventKey) throw error
    console.error(
      '[mention-alerts] failed to persist alerts for message',
      target.messageId,
      error,
    )
    return
  }

  // The push a person's own @mention gets (`<author> mentioned you in
  // <channel>`). An agent's message had the bell row and nothing else: a live
  // turn rings only whoever asked, so the person an agent named — or a card
  // asked — heard nothing on their phone. Addressed to exactly the people just
  // alerted; the dispatch still applies mute, preferences, the surface they
  // are looking at and each recipient's own reading of the message's sources,
  // and claims `push:message:<id>` per device, so a requester who is also
  // named is rung once.
  if (alertedUserIds.length > 0) {
    try {
      await enqueueQueueJob(deps.prisma, {
        idempotencyKey: `push:mention:${target.messageId}`,
        payload: PushDispatchJobPayloadSchema.parse({
          ...(target.actorUserId ? { authorUserId: target.actorUserId } : {}),
          channelId: target.channelId,
          contentSnippet: '',
          contentVisibility: 'generic',
          mentionUserIds: alertedUserIds,
          messageId: target.messageId,
          organizationId: target.organizationId,
          recipientUserIds: alertedUserIds,
          ...(rootMessageId ? { rootMessageId } : {}),
          threadId: target.threadId,
        }),
        topic: 'push.dispatch',
      })
    } catch (error) {
      if (target.durableEventKey) throw error
      console.error('[mention-alerts] failed to queue the mention push for message', target.messageId, error)
    }
  }

  for (const userId of alertedUserIds) {
    try {
      await deps.realtimeTransport.publishWs(target.scopes, {
        data: {
          userId: parseUserId(userId),
          kind: 'mention' as const,
          messageId: target.messageId,
          threadId: parseThreadId(target.threadId),
          channelId: parseChannelId(target.channelId),
          actorUserId: target.actorUserId ? parseUserId(target.actorUserId) : undefined,
          actorAgentId: target.actorAgentId ? parseAgentId(target.actorAgentId) : undefined,
          createdAt: target.messageCreatedAt.toISOString(),
        },
        event: 'alert.created',
        ...(target.durableEventKey
          ? {
              idempotencyKey: `${target.durableEventKey}:${userId}`,
              ts: target.messageCreatedAt.toISOString(),
            }
          : {}),
      })
    } catch (error) {
      if (target.durableEventKey) throw error
      console.error(
        '[mention-alerts] failed to publish alert.created for message',
        target.messageId,
        error,
      )
    }
  }
}

export const createMessageMentionAlerts = async (
  deps: AlertDeps,
  input: AlertTarget & { content: string },
): Promise<void> => {
  if (!input.content.includes('@')) {
    return
  }

  let mentionedUserIds: string[]
  try {
    // The same audience a person's send resolves against: members, plus every
    // active organisation member in an open channel. A non-member of a private
    // channel is never addressed, so they get no alert and no follow.
    mentionedUserIds = resolveMessageMentions(input.content, {
      members: await readWorkerMentionPeople(deps, input),
    }).userIds
  } catch (error) {
    if (input.durableEventKey) throw error
    console.error(
      '[mention-alerts] failed to resolve mentions for message',
      input.messageId,
      error,
    )
    return
  }
  if (mentionedUserIds.length === 0) return

  await alertRecipients(deps, input, mentionedUserIds)
}

/**
 * The people an agent card names are being asked for something, so they get
 * the ordinary mention bell and the mention-framed push — no new alert kind,
 * no new surface. A thread-wide card names nobody and alerts nobody: it is
 * read like any other message in the room.
 */
export const alertCardRespondents = async (
  deps: AlertDeps,
  input: AlertTarget & { recipientUserIds: string[] },
): Promise<void> => {
  if (input.recipientUserIds.length === 0) return
  await alertRecipients(deps, input, input.recipientUserIds)
}
