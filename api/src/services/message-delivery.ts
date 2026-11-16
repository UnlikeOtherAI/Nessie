import type { ChannelSystemType, PrismaClient } from '@prisma/client'

import { captureUserMessageMemory, type CaptureConfig } from '@nessie/memory'
import {
  originalHumanAuthorId,
  publishMessageEnvelope,
  type AnnouncedMessage,
} from '@nessie/runtime'
import {
  parseChannelId,
  parseThreadId,
  parseUserId,
  type AuthorizedActionContext,
  type WsScope,
} from '@nessie/schemas'

import { announceClosedAgentCards } from './agent-card-closed-announce.js'
import type { CreateThreadMessageResult } from './message-create.js'

/**
 * Post-commit announcements and memory capture for a created user message.
 *
 * `createThreadMessage` commits the message, attachments, alerts, push jobs
 * and agent wake together. This service announces that durable result to open
 * feeds and captures memory; neither step decides whether the send committed.
 *
 * This is one service rather than one route's tail because more than one
 * surface creates a message as the person. The voice call's `pa_send` is the
 * second: a request handed to the assistant mid-call has to start a run
 * indistinguishable from a typed one, and a second copy of this sequence would
 * be a second copy that drifts — a message that pushes but never orchestrates,
 * or orchestrates but never announces itself.
 *
 * What stays with the caller is the HTTP shape of a request: the oversized-body
 * refusal, the secret scan, attachment ids to link, and the
 * response body. What lives here is what is true of the message regardless of
 * who posted it.
 *
 * Every step past the message row is best-effort in the same way it always
 * was: the row is the record of truth, and a failed announcement costs a
 * refresh rather than the message.
 */

type CreatedThreadMessage = Extract<CreateThreadMessageResult, { kind: 'created' }>

type BuildChannelRealtimeScopes = (input: {
  channelId: string
  organizationId: string
  systemChannelType?: string | null
  visibility?: string
}) => WsScope[]

type MessageRealtimePublisher = {
  publishWs: (
    scopes: WsScope[],
    input: { data: unknown; event: string; ts?: string },
  ) => Promise<unknown>
}

/** Just enough of a Fastify logger to report a step that failed. */
type DeliveryLog = {
  error: (details: Record<string, unknown>, message: string) => void
}

export type MessageDeliveryDeps = {
  buildChannelRealtimeScopes: BuildChannelRealtimeScopes
  /** Null on a deployment with memory capture switched off. */
  messageMemoryCaptureConfig: CaptureConfig | null
  prisma: PrismaClient
  realtimeHub: MessageRealtimePublisher
}

export type DeliveredMessageThread = {
  id: string
  channel: {
    id: string
    systemChannelType: ChannelSystemType | null
    type: 'dm' | 'standard'
    visibility?: string
  }
}

export type MessageEnvelopeDeps = {
  buildChannelRealtimeScopes: BuildChannelRealtimeScopes
  realtimeHub: MessageRealtimePublisher
}

/** The channel the announcement is scoped to. */
export type MessageEnvelopeChannel = {
  id: string
  organizationId: string
  visibility?: string
  /**
   * Load-bearing, not decoration: a delegated system DM announces to the
   * channel scope alone, while every other channel also announces
   * organization-wide. Omitting it publishes a private DM to the whole
   * organization.
   */
  systemChannelType?: string | null
}

export type { AnnouncedMessage }

/**
 * The `message.new` announcement for an API-side surface.
 *
 * The envelope itself belongs to `@nessie/runtime`
 * (`publishMessageEnvelope`) because the worker announces messages too; what
 * this pair adds is the API's channel-scope rule, so `role`, the id branding
 * and who may see the announcement are each decided once. Publishing is
 * best-effort in the same way it always was — the row is the record of truth —
 * but the failure policy stays with the caller, which knows whether a dropped
 * announcement costs a refresh or a run.
 */
export const publishMessageNew = async (
  deps: MessageEnvelopeDeps,
  input: {
    channel: MessageEnvelopeChannel
    message: AnnouncedMessage
    /** Whom the message alerts as mentioned; see `MessageMentionUserIdsSchema`. */
    mentionUserIds?: readonly string[]
    threadId: string
  },
): Promise<void> => {
  await publishMessageEnvelope(
    deps.realtimeHub,
    deps.buildChannelRealtimeScopes({
      channelId: input.channel.id,
      organizationId: input.channel.organizationId,
      systemChannelType: input.channel.systemChannelType,
      visibility: input.channel.visibility,
    }),
    {
      channelId: input.channel.id,
      ...(input.mentionUserIds ? { mentionUserIds: input.mentionUserIds } : {}),
      message: input.message,
      threadId: input.threadId,
    },
  )
}

/**
 * The same envelope for a reply (#233), which carries its root so clients can
 * update the reply panel without touching the top-level feed.
 */
export const publishMessageReply = async (
  deps: MessageEnvelopeDeps,
  input: {
    channel: MessageEnvelopeChannel
    message: AnnouncedMessage
    /** Whom the reply alerts as mentioned; see `MessageMentionUserIdsSchema`. */
    mentionUserIds?: readonly string[]
    rootMessageId: string
    threadId: string
  },
): Promise<void> => {
  await publishMessageEnvelope(
    deps.realtimeHub,
    deps.buildChannelRealtimeScopes({
      channelId: input.channel.id,
      organizationId: input.channel.organizationId,
      systemChannelType: input.channel.systemChannelType,
      visibility: input.channel.visibility,
    }),
    {
      channelId: input.channel.id,
      ...(input.mentionUserIds ? { mentionUserIds: input.mentionUserIds } : {}),
      message: input.message,
      rootMessageId: input.rootMessageId,
      threadId: input.threadId,
    },
  )
}

export type DeliverCreatedMessageInput = {
  actorContext: AuthorizedActionContext
  log: DeliveryLog
  result: CreatedThreadMessage
  thread: DeliveredMessageThread
  /**
   * The thread is a ticket's work thread: the message starts no ordinary run.
   * It wakes the thread's work record instead, as a `thread_message` follow
   * (docs/standards/ticket-work.md → "The work thread").
   */
  ticketWorkThread?: boolean
}

export const deliverCreatedMessage = async (
  deps: MessageDeliveryDeps,
  input: DeliverCreatedMessageInput,
): Promise<void> => {
  const { actorContext, log, result, thread } = input
  const { buildChannelRealtimeScopes, realtimeHub } = deps
  const sourceAuthorUserId = thread.channel.visibility && thread.channel.visibility !== 'public'
    ? originalHumanAuthorId(result.message)
    : null

  // A memory is filed in the team it was written from; with no selected team
  // there is nothing to file it under.
  const memoryTeamId = actorContext.tenant.teamId
  // Automatic capture has deployment-only extraction and embedding clients.
  // Use the send's immutable source decision before reading those dependencies.
  const messageMemoryCaptureConfig = result.message.embeddingSource === 'deployment' && memoryTeamId
    ? deps.messageMemoryCaptureConfig : null
  if (messageMemoryCaptureConfig && memoryTeamId) {
    // Fire-and-forget: memory capture must never delay message posting.
    void captureUserMessageMemory(
      {
        channelId: thread.channel.id,
        content: result.message.content,
        memoryOrigin:
          thread.channel.systemChannelType === 'personal_assistant'
            ? 'personal_assistant_dm'
            : 'user_authored_team_message',
        messageId: result.message.id,
        organizationId: actorContext.tenant.organizationId,
        projectId: actorContext.tenant.projectId,
        teamId: memoryTeamId,
        sourceAudience: thread.channel.type === 'dm' ? 'dm' : 'channel',
        threadId: thread.id,
        userId: actorContext.actor.actorId,
        sessionId: actorContext.actionContext.sessionId,
        taskId: actorContext.actionContext.taskId,
        agentId: actorContext.actionContext.agentId,
        actorId: actorContext.actor.actorId,
        actorType: actorContext.actor.actorType,
        requestId: actorContext.actionContext.requestId,
        correlationId: actorContext.actionContext.correlationId,
        systemComponent: 'memory-capture',
        privateConversationSources: sourceAuthorUserId
          ? [{ sourceAuthorUserId, sourceChannelId: thread.channel.id }]
          : [],
      },
      messageMemoryCaptureConfig,
    ).catch((error) =>
      log.error(
        { err: error, messageId: result.message.id },
        'capture_user_message_memory_failed',
      ))
  }

  const envelopeDeps = { buildChannelRealtimeScopes, realtimeHub }
  const channel: MessageEnvelopeChannel = {
    id: thread.channel.id,
    organizationId: actorContext.tenant.organizationId,
    systemChannelType: thread.channel.systemChannelType,
    visibility: thread.channel.visibility,
  }

  const announce = async (publish: () => Promise<unknown>): Promise<void> => {
    try {
      await publish()
    } catch (error) {
      log.error({ err: error, messageId: result.message.id }, '[messages] publication failed after commit')
    }
  }

  const replyRoot = result.replyRoot
  if (replyRoot) {
    // Reply threads (#233): a reply announces itself as `message.reply` (so
    // clients can update the reply panel without touching the top-level
    // feed), followed by the root's fresh materialized metadata.
    await announce(() => publishMessageReply(envelopeDeps, {
      channel,
      message: result.message,
      ...(result.mentionUserIds ? { mentionUserIds: result.mentionUserIds } : {}),
      rootMessageId: replyRoot.rootMessageId,
      threadId: thread.id,
    }))
    await announce(() => realtimeHub.publishWs(
      buildChannelRealtimeScopes({
        channelId: channel.id,
        organizationId: channel.organizationId,
        systemChannelType: channel.systemChannelType,
        visibility: channel.visibility,
      }),
      {
        data: {
          channelId: parseChannelId(thread.channel.id),
          threadId: parseThreadId(thread.id),
          rootMessageId: replyRoot.rootMessageId,
          replyCount: replyRoot.metadata.replyCount,
          lastReplyAt: replyRoot.metadata.lastReplyAt?.toISOString(),
          replyParticipantIds: replyRoot.metadata.replyParticipantIds,
        },
        event: 'message.reply.meta',
      },
    ))
  } else {
    // Mentions ride on the frame so the open app can judge its banner under
    // the Mentions switch; a restricted message carries them too, because the
    // `mention` `alert.created` frames below name the same people on the same
    // scopes (`MessageMentionUserIdsSchema`).
    await announce(() => publishMessageNew(envelopeDeps, {
      channel,
      message: result.message,
      ...(result.mentionUserIds ? { mentionUserIds: result.mentionUserIds } : {}),
      threadId: thread.id,
    }))
  }

  // "Also send to #channel" copy: a normal top-level `message.new` under the
  // copy's own id. It is informational only — no push/orchestration below.
  const broadcastMessage = result.broadcastMessage
  if (broadcastMessage) {
    await announce(() => publishMessageNew(envelopeDeps, {
      channel,
      message: broadcastMessage,
      threadId: thread.id,
    }))
  }

  // Durable mention alerts were written in the create transaction; fan out
  // one alert.created event per recipient. Best-effort — the rows are the
  // record of truth, a missed event only delays a badge refresh.
  for (const alertedUserId of result.alertedUserIds) {
    try {
      await realtimeHub.publishWs(
        buildChannelRealtimeScopes({
          channelId: thread.channel.id,
          organizationId: actorContext.tenant.organizationId,
          systemChannelType: thread.channel.systemChannelType,
          visibility: thread.channel.visibility,
        }),
        {
          data: {
            userId: parseUserId(alertedUserId),
            kind: 'mention' as const,
            ...(result.message.isAnnouncement ? { isAnnouncement: true } : {}),
            messageId: result.message.id,
            threadId: parseThreadId(thread.id),
            channelId: parseChannelId(thread.channel.id),
            actorUserId: parseUserId(actorContext.actor.actorId),
            createdAt: result.message.createdAt.toISOString(),
          },
          event: 'alert.created',
        },
      )
    } catch (error) {
      log.error(
        { err: error, messageId: result.message.id, alertedUserId },
        '[alerts] failed to publish alert.created',
      )
    }
  }

  // The work record's job was enqueued with the message itself
  // (`createThreadMessage`'s `ticketWorkSteer`); nothing else wakes an agent here.
  if (input.ticketWorkThread) return

  // The message answered the room agent's waiting card and resumed its run in
  // the send's own transaction. That run is its answer: orchestrating it too
  // would queue a second reply (`resolveCardResponseDecisions` reads the card).
  if (result.answeredCard) {
    await announceClosedAgentCards(deps, [result.answeredCard])
    return
  }
}
