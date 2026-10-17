import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import {
  detectSecrets,
  parseThreadId,
  ThreadMessageRecordSchema,
} from '@nessie/schemas'
import { notificationPreview } from '@nessie/runtime'
import {
  canPostInTicketWorkThread,
  findTicketWorkThread,
  TICKET_WORK_THREAD_READ_ONLY_SENTENCE,
} from '@nessie/team-admin'
import {
  ListThreadMessagesQuerySchema,
  ToggleMessageReactionBodySchema,
  UpdateThreadMessageBodySchema,
} from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { softDeleteMessage, updateMessage } from '../services/message-edit.js'
import { mapMessageRecordWithAttachments } from '../services/message-read-model.js'
import { listThreadMessages } from '../services/message-thread-feed.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { toggleUserReaction } from '../services/message-reactions.js'
import { registerThreadDocumentStreamRoutes } from './thread-document-streams.js'
import { registerThreadReminderRoutes } from './thread-reminders.js'
import { registerCreateThreadMessageRoute } from './thread-message-create.js'
import { registerAnnouncementConfirmationRoutes } from './announcement-confirmations.js'
import { registerThreadReplyRoutes } from './thread-replies.js'
import { registerThreadActivityRoutes } from './thread-activity.js'
import { registerThreadStreamRoute } from './thread-stream.js'
import { registerUnreadDirectMessageRoutes } from './unread-direct-messages.js'
import { registerThreadStateRoutes } from './thread-state-routes.js'
import type { RouteDeps } from './types.js'

export const registerThreadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const {
    prisma,
    realtimeHub,
    requireActorContext,
    buildChannelRealtimeScopes,
  } = deps

  registerThreadActivityRoutes(app, deps)
  registerThreadReminderRoutes(app, deps)
  registerUnreadDirectMessageRoutes(app, deps)
  registerThreadStateRoutes(app, deps)

  app.get('/api/threads/:threadId/messages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId } = request.params as { threadId: string }
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const query = parseInput(ListThreadMessagesQuerySchema, request.query ?? {}, reply)
    if (!query) {
      return reply
    }
    const page = await listThreadMessages(prisma, thread.id, {
      after: query.after,
      before: query.before,
      limit: query.limit,
      senderId: query.senderId,
      rootMessageId: query.rootMessageId,
      // Disclosure predicate: thread visibility admits the caller to the thread,
      // but a message drawn from sources they cannot reach is still withheld.
      organizationId: actorContext.tenant.organizationId,
      ...(actorContext.actor.actorType === 'user'
        ? { viewerUserId: actorContext.actor.actorId }
        : {}),
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
    })
    return createApiResponse(
      ThreadMessageRecordSchema.array().parse(page.data),
      page.meta,
    )
  })

  registerCreateThreadMessageRoute(app, deps)
  registerAnnouncementConfirmationRoutes(app, deps)
  registerThreadReplyRoutes(app, deps)
  // Live document composition (bootstrap + address-bar retarget).
  registerThreadDocumentStreamRoutes(app, deps)

  app.post('/api/threads/:threadId/messages/:messageId/reactions', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId, messageId } = request.params as { threadId: string; messageId: string }
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const body = parseInput(ToggleMessageReactionBodySchema, request.body, reply)
    if (!body) return reply

    const reaction = await toggleUserReaction(prisma, {
      messageId,
      threadId: thread.id,
      userId: actorContext.actor.actorId,
      emoji: body.emoji,
    })
    if (reaction.kind === 'not_found') {
      sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
      return reply
    }

    await realtimeHub.publishWs(
      buildChannelRealtimeScopes({
        channelId: thread.channel.id,
        organizationId: actorContext.tenant.organizationId,
        systemChannelType: thread.channel.systemChannelType,
        visibility: thread.channel.visibility,
      }),
      {
        data: { messageId, userId: actorContext.actor.actorId, emoji: body.emoji },
        event: 'message.reaction',
      },
    )

    return reply
      .code(reaction.kind === 'created' ? 201 : 200)
      .send(createApiResponse({ ok: true }))
  })

  // ─── sp-messaging slice: edit + soft-delete ──────────────────────────────
  app.patch('/api/threads/:threadId/messages/:messageId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId, messageId } = request.params as {
      threadId: string
      messageId: string
    }
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const body = parseInput(UpdateThreadMessageBodySchema, request.body, reply)
    if (!body) {
      return reply
    }
    if (detectSecrets(body.content).length > 0) {
      sendApiError(
        reply,
        422,
        'SECRET_INTERCEPTED',
        'A possible credential was intercepted before this message was saved. Save it through Secrets instead.',
      )
      return reply
    }
    // A work thread's message steers the ticket's work, so editing one is
    // writing there again: only someone who can still edit the ticket's board
    // may, or a stale steer would keep reaching the agent as trusted.
    const workThread = await findTicketWorkThread(prisma, thread.id)
    if (workThread && !(await canPostInTicketWorkThread(prisma, {
      thread: workThread,
      userId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
    }))) {
      sendApiError(reply, 403, 'TICKET_WORK_THREAD_READ_ONLY', TICKET_WORK_THREAD_READ_ONLY_SENTENCE)
      return reply
    }

    const result = await updateMessage(prisma, {
      content: body.content,
      messageId,
      threadId: thread.id,
      userId: actorContext.actor.actorId,
      actorContext,
    })
    if (result.kind === 'not_found') {
      sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
      return reply
    }
    if (result.kind === 'forbidden') {
      sendApiError(reply, 403, 'FORBIDDEN', 'Only the author can edit this message')
      return reply
    }
    if (result.kind === 'immutable' && result.record === 'research_card') {
      sendApiError(
        reply,
        409,
        'MESSAGE_IMMUTABLE_RESEARCH_CARD',
        'This message shows a research and cannot be edited. Delete it instead, or start a new research.',
      )
      return reply
    }
    if (result.kind === 'immutable' && result.record === 'confirmation') {
      sendApiError(reply, 409, 'MESSAGE_IMMUTABLE_CONFIRMATION', 'A confirmation-required announcement cannot be edited')
      return reply
    }
    if (result.kind === 'immutable') {
      sendApiError(
        reply,
        409,
        'MESSAGE_IMMUTABLE_CARD_RESPONSE',
        'This message records a card response and cannot be edited. Delete it instead, or ask the agent to post a new card.',
      )
      return reply
    }

    const record = await mapMessageRecordWithAttachments(prisma, result.message, {
      channelId: thread.channel.id,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
    })
    await realtimeHub.publishWs(
      buildChannelRealtimeScopes({
        channelId: thread.channel.id,
        organizationId: actorContext.tenant.organizationId,
        systemChannelType: thread.channel.systemChannelType,
        visibility: thread.channel.visibility,
      }),
      {
        data: {
          contentPreview: notificationPreview(record.content, 200),
          editedAt: record.editedAt ?? new Date().toISOString(),
          messageId: record.id,
          threadId: parseThreadId(thread.id),
        },
        event: 'message.updated',
      },
    )

    return createApiResponse(ThreadMessageRecordSchema.parse(record))
  })

  app.delete('/api/threads/:threadId/messages/:messageId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId, messageId } = request.params as {
      threadId: string
      messageId: string
    }
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    // Only the author may delete a message; `softDeleteMessage` decides.
    const result = await softDeleteMessage(prisma, {
      messageId,
      threadId: thread.id,
      userId: actorContext.actor.actorId,
      actorContext,
    })
    if (result.kind === 'not_found') {
      sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
      return reply
    }
    if (result.kind === 'forbidden') {
      sendApiError(
        reply,
        403,
        'FORBIDDEN',
        'Only the author or a channel manager can delete this message',
      )
      return reply
    }

    // A channel manager may delete a message they were never entitled to read,
    // so the record echoed back to them goes through the disclosure predicate
    // like any other read.
    const record = await mapMessageRecordWithAttachments(prisma, result.message, {
      channelId: thread.channel.id,
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId ?? null,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    await realtimeHub.publishWs(
      buildChannelRealtimeScopes({
        channelId: thread.channel.id,
        organizationId: actorContext.tenant.organizationId,
        systemChannelType: thread.channel.systemChannelType,
        visibility: thread.channel.visibility,
      }),
      {
        data: {
          deletedAt: record.deletedAt ?? new Date().toISOString(),
          messageId: record.id,
          threadId: parseThreadId(thread.id),
        },
        event: 'message.deleted',
      },
    )

    return createApiResponse(ThreadMessageRecordSchema.parse(record))
  })

  // Live SSE stream (messages/thinking/document events). Split into its own
  // module — see thread-stream.ts for why it registers by viewer, not thread id.
  registerThreadStreamRoute(app, deps)
}
