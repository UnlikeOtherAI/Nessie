import type { PrismaClient } from '@prisma/client'
import { notificationPreview, publishMessageEnvelope, type PgRealtimeTransport } from '@nessie/runtime'
import {
  parseAgentId,
  parseChannelId,
  parseRunId,
  parseThreadId,
  type RunStatus,
  type TaskStatus,
  type WsScope,
} from '@nessie/schemas'
import { buildScopes } from './scopes.js'
import { publishTaskUpdated as publishSharedTaskUpdated } from '@nessie/team-admin'
import type { ReplyPlacement, RunContext } from './types.js'
export { publishAgentTodoUpdated } from '@nessie/team-admin'

export const publishRunUpdated = async (
  realtimeTransport: PgRealtimeTransport,
  context: RunContext,
  status: RunStatus,
  options: { idempotencyKey?: string; timestamp?: string } = {},
): Promise<void> => {
  await realtimeTransport.publishWs(buildScopes(context), {
    data: {
      agentId: parseAgentId(context.agent.id),
      runId: parseRunId(context.run.id),
      status,
    },
    event: 'run.updated',
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    ...(options.timestamp ? { ts: options.timestamp } : {}),
  })
}

export const publishAgentStatus = async (
  realtimeTransport: PgRealtimeTransport,
  context: RunContext,
  input: {
    status: | 'idle'
    | 'thinking'
    | 'executing'
    | 'waiting_approval'
    | 'waiting_input'
    | 'error'
    currentRunId?: string
    currentToolName?: string
    currentToolStartedAt?: string
    since?: string
  },
  options: { idempotencyKey?: string; timestamp?: string } = {},
): Promise<void> => {
  await realtimeTransport.publishWs(buildScopes(context), {
    data: {
      agentId: parseAgentId(context.agent.id),
      status: input.status,
      since: input.since ?? new Date().toISOString(),
      currentRunId: input.currentRunId ? parseRunId(input.currentRunId) : undefined,
      currentToolName: input.currentToolName,
      currentToolStartedAt: input.currentToolStartedAt,
    },
    event: 'agent.status',
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    ...(options.timestamp ? { ts: options.timestamp } : {}),
  })
}

// Publishes the message-created WS event for a run-authored message. With
// reply-thread placement (#233) set, publishes `message.reply` instead.
export const publishMessageCreated = async (
  realtimeTransport: PgRealtimeTransport,
  context: RunContext,
  input: {
    content: string
    messageId: string
    role: 'assistant' | 'system' | 'user'
    // A delegated owner-authored post (the personal assistant acting for its
    // owner) carries no agent author, mirroring a human-authored message.
    authoredByOwner?: boolean
    // The people this message alerts as mentioned, as its writer resolved them
    // for the alerts (`resolveMessageMentionRecipients`, a card's
    // respondents). Rides on the frame; see `MessageMentionUserIdsSchema`.
    mentionUserIds?: readonly string[]
    // When present, the message is a reply: publish `message.reply` INSTEAD of
    // `message.new`, followed by the root's updated `message.reply.meta`.
    reply?: ReplyPlacement
    /**
     * True when the message carries a disclosure basis. WS scopes are channel-
     * and organization-wide (`buildScopes`), so a content preview here reaches
     * every connected member regardless of entitlement — a leak no read-side
     * predicate can close, because it happens on the wire. A restricted message
     * therefore publishes **content-free**: entitled clients refetch through the
     * gated list endpoint, and everyone else learns only that something arrived.
     */
    restricted?: boolean
  },
  options: { idempotencyKey?: string; timestamp?: string; channelOnly?: boolean } = {},
): Promise<void> => {
  const scopes = options.channelOnly ? [{ kind: 'channel' as const, channelId: parseChannelId(context.channel.id) }]
    : buildScopes(context)
  const { reply } = input
  // The envelope itself is `@nessie/runtime`'s (`publishMessageEnvelope`), so
  // the worker's announcement and the API's are one payload shape rather than
  // two that drift; what stays here is the scope set and the failure policy.
  await publishMessageEnvelope(realtimeTransport, scopes, {
    channelId: context.channel.id,
    ...(input.mentionUserIds ? { mentionUserIds: input.mentionUserIds } : {}),
    message: {
      // A delegated owner-authored post carries no agent author.
      agentId: input.authoredByOwner ? null : context.agent.id,
      content: input.content,
      id: input.messageId,
      ...(input.restricted ? { restricted: true } : {}),
      role: input.role,
    },
    ...(reply ? { rootMessageId: reply.rootMessageId } : {}),
    threadId: context.run.threadId,
  }, options)
  // The restricted envelope is an intentionally content-free wake-up marker.
  // Reply-thread counts, timestamps, and participants are durable metadata for
  // the withheld row, so only a reader of the reply itself may refetch them.
  if (reply && !input.restricted) {
    await realtimeTransport.publishWs(scopes, {
      data: {
        channelId: parseChannelId(context.channel.id),
        threadId: parseThreadId(context.run.threadId),
        rootMessageId: reply.rootMessageId,
        replyCount: reply.meta.replyCount,
        lastReplyAt: reply.meta.lastReplyAt?.toISOString(),
        replyParticipantIds: reply.meta.replyParticipantIds,
      },
      event: 'message.reply.meta',
      ...(options.idempotencyKey
        ? { idempotencyKey: `${options.idempotencyKey}:reply-meta` }
        : {}),
      ...(options.timestamp ? { ts: options.timestamp } : {}),
    })
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Whom an announced message's frame named as mentioned, read back from the
 * realtime ledger by the announcement's idempotency key. Null when nothing has
 * been announced under that key.
 *
 * A keyed announcement is replayed when its job is redelivered, and
 * `publishWsEvent` refuses a replay whose payload differs from the stored one.
 * The mention list is the one part of a message's frame resolved from live
 * data (the room's people), and the build that announced first may predate the
 * field. So a replay announces the list the first attempt announced; resolving
 * it again would make every redelivery fail once the two differ.
 */
export const readAnnouncedMentionUserIds = async (
  prisma: Pick<PrismaClient, 'realtimeEvent'>,
  idempotencyKey: string,
): Promise<string[] | null> => {
  const announced = await prisma.realtimeEvent.findUnique({
    select: { payload: true },
    where: { idempotencyKey },
  })
  if (!announced) return null
  const data = isRecord(announced.payload) ? announced.payload['data'] : null
  const ids = isRecord(data) ? data['mentionUserIds'] : null
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
}

export const publishTaskUpdated = async (
  realtimeTransport: PgRealtimeTransport,
  scopes: WsScope[],
  taskId: string,
  status: TaskStatus,
  options: { idempotencyKey?: string; timestamp?: string } = {},
): Promise<void> => publishSharedTaskUpdated(realtimeTransport, scopes, taskId, status, options)

/**
 * A message changed in place (the rolling watch status). Distinct from
 * `message.created`: clients refresh the open thread but must not treat it as
 * new activity — no unread bump, no notification.
 */
export const publishMessageUpdated = async (
  transport: PgRealtimeTransport,
  context: RunContext,
  input: {
    content: string
    editedAt: Date
    messageId: string
    /** See `publishMessageCreated`: a restricted edit publishes content-free. */
    restricted?: boolean
  },
  options: { idempotencyKey?: string; timestamp?: string } = {},
): Promise<void> => {
  await transport.publishWs(buildScopes(context), {
    data: {
      ...(input.restricted
        ? { restricted: true as const }
        : { contentPreview: notificationPreview(input.content, 200) }),
      editedAt: input.editedAt.toISOString(),
      messageId: input.messageId,
      threadId: parseThreadId(context.run.threadId),
    },
    event: 'message.updated',
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    ...(options.timestamp ? { ts: options.timestamp } : {}),
  })
}
