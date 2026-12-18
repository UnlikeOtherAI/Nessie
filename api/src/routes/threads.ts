import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { reachOf, selectedTeamIdOf } from '@nessie/db'

import {
  detectSecrets,
  isAdminActor,
  parseOrganizationId,
  parseThreadId,
  parseUserId,
} from '@nessie/schemas'
import { notificationPreview } from '@nessie/runtime'
import {
  canPostInTicketWorkThread,
  findTicketWorkThread,
  TICKET_WORK_THREAD_READ_ONLY_SENTENCE,
} from '@nessie/team-admin'
import {
  ListThreadMessagesQuerySchema,
  MarkThreadReadBodySchema,
  RunThinkingLogSchema,
  ThreadMessageRecordSchema,
  ThreadThinkingSchema,
  ToggleMessageReactionBodySchema,
  UpdateThreadMessageBodySchema,
} from '../contracts/messaging.js'
import { acknowledge, createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { isPersonsOwnSession } from '../lib/person-session.js'
import { messageDisplayScopeOf } from '../lib/viewer-scope.js'
import { softDeleteMessage, updateMessage } from '../services/message-edit.js'
import {
  listThreadMessages,
  mapMessageRecordWithAttachments,
} from '../services/message-read-model.js'
import { findThreadForUser, markThreadRead } from '../services/message-read-state.js'
import { ticketWorkViewerEntitlements } from '../services/ticket-work-viewer.js'
import { toggleUserReaction } from '../services/message-reactions.js'
import { loadRunThinkingLog, loadThreadThinking } from '../services/run-thinking.js'
import { canUserReadRunBasis } from '../services/run-disclosure.js'
import { registerThreadDocumentStreamRoutes } from './thread-document-streams.js'
import { registerThreadReminderRoutes } from './thread-reminders.js'
import { registerCreateThreadMessageRoute } from './thread-message-create.js'
import { registerAnnouncementConfirmationRoutes } from './announcement-confirmations.js'
import { registerThreadReplyRoutes } from './thread-replies.js'
import { registerThreadActivityRoutes } from './thread-activity.js'
import { registerThreadCardTextRoute } from './thread-card-text.js'
import { registerThreadStreamRoute } from './thread-stream.js'
import { registerUnreadDirectMessageRoutes } from './unread-direct-messages.js'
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

  app.get('/api/v1/messaging/threads/:threadId/messages', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId } = routeParams(request.params, 'threadId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      reachOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const query = parseInput(ListThreadMessagesQuerySchema, request.query ?? {}, reply)
    if (!query) {
      return reply
    }
    if (query.channelId && query.channelId.toLowerCase() !== thread.channel.id) {
      return sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
    }
    const page = await listThreadMessages(prisma, thread.id, {
      signedThreadRead: request.authenticatedWith === 'session',
      sourceActor: actorContext,
      after: query.after,
      before: query.before,
      limit: query.limit,
      senderId: query.senderId,
      rootMessageId: query.rootMessageId,
      // Disclosure predicate: thread visibility admits the caller to the thread,
      // but a message drawn from sources they cannot reach is still withheld.
      organizationId: actorContext.tenant.organizationId,
      ...(actorContext.actor.actorType === 'user'
        ? { viewerUserId: actorContext.actor.actorId, includeAuthorSendKeys: true }
        : {}),
      personDisplays: deps.personDisplays,
      teamId: actorContext.tenant.teamId ?? null,
      displayScope: messageDisplayScopeOf(actorContext),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
    })
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse(
      ThreadMessageRecordSchema.array().parse(page.data),
      page.meta,
    )
  })

  registerCreateThreadMessageRoute(app, deps)
  registerThreadCardTextRoute(app, deps)
  registerAnnouncementConfirmationRoutes(app, deps)
  registerThreadReplyRoutes(app, deps)
  // Live document composition (bootstrap + address-bar retarget). Split out for
  // the same reason as the two above: this module is at its size budget.
  registerThreadDocumentStreamRoutes(app, deps)

  // ─── Agent thought process ────────────────────────────────────────────────
  // Both routes gate on thread visibility exactly like the SSE stream route
  // below, then require the run to belong to that thread — a run from another
  // thread is indistinguishable from a missing one.
  app.get('/api/v1/messaging/threads/:threadId/thinking', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId } = routeParams(request.params, 'threadId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      reachOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    return createApiResponse(
      ThreadThinkingSchema.parse(
        await loadThreadThinking(prisma, thread.id, {
          organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId ?? null,
          userId: actorContext.actor.actorId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
        }),
      ),
    )
  })

  app.get('/api/v1/messaging/threads/:threadId/runs/:runId/thinking', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId, runId } = routeParams(request.params, 'threadId', 'runId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      reachOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const log = await loadRunThinkingLog(prisma, {
      runId,
      threadId: thread.id,
      // A tool line's screenshots are listed only for a viewer the attachment
      // routes would serve them to.
      viewer: {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity,
        userId: actorContext.actor.actorId,
      },
    })
    if (!log) {
      sendApiError(reply, 404, 'RUN_NOT_FOUND', 'Run not found')
      return reply
    }

    // The thought log inherits the reply's provenance: a viewer withheld the
    // restricted answer must not read the reasoning that produced it. Answering
    // 404 (rather than 403) keeps this consistent with the route's existing
    // "do not confirm what you cannot see" behaviour above.
    const readable = await canUserReadRunBasis(prisma, {
      organizationId: actorContext.tenant.organizationId,
      runId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    })
    if (!readable) {
      sendApiError(reply, 404, 'RUN_NOT_FOUND', 'Run not found')
      return reply
    }

    return createApiResponse(RunThinkingLogSchema.parse(log))
  })

  app.post('/api/v1/messaging/threads/:threadId/read', { config: { guest: true } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId } = routeParams(request.params, 'threadId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      reachOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const body = parseInput(MarkThreadReadBodySchema, request.body ?? {}, reply)
    if (!body) {
      return reply
    }

    if (body.unread && !deps.requireUserActor(actorContext, reply)) return reply
    const marked = await markThreadRead(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId ?? null,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      rootMessageId: body.rootMessageId,
      lastReadMessageId: body.lastReadMessageId,
      unread: body.unread,
      preserveUnreadMarks: body.preserveUnreadMarks,
      sourceActor: actorContext,
      threadId: thread.id,
      userId: actorContext.actor.actorId,
    })
    if (!marked) {
      sendApiError(reply, 404, 'REPLY_ROOT_NOT_FOUND', 'Reply conversation not found')
      return reply
    }

    // Read state is per person. Deliver a durable, recipient-private event so
    // their other sessions refresh immediately without exposing a read receipt
    // to every channel participant.
    await realtimeHub.publishWs([
      { kind: 'organization', organizationId: actorContext.tenant.organizationId },
      {
        kind: 'user',
        organizationId: parseOrganizationId(actorContext.tenant.organizationId),
        userId: parseUserId(actorContext.actor.actorId),
      },
    ], {
      data: { rootMessageId: body.rootMessageId, threadId: thread.id,
        ...((body.unread || body.preserveUnreadMarks) && { refreshReadState: true }) },
      event: 'thread.read',
    })

    return reply.code(200).send(acknowledge())
  })

  app.post('/api/v1/messaging/threads/:threadId/messages/:messageId/reactions', { config: { guest: true } },
    async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId, messageId } = routeParams(request.params, 'threadId', 'messageId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      reachOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const body = parseInput(ToggleMessageReactionBodySchema, request.body, reply)
    if (!body) return reply

    const reaction = await toggleUserReaction(prisma, {
      actorContext,
      messageId,
      organizationId: actorContext.tenant.organizationId,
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
      .send(acknowledge())
  })

  // ─── sp-messaging slice: edit + soft-delete ──────────────────────────────
  app.patch('/api/v1/messaging/threads/:threadId/messages/:messageId', { config: { guest: true } },
    async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId, messageId } = routeParams(request.params, 'threadId', 'messageId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      reachOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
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
      isOrganizationAdmin: isAdminActor(actorContext),
      liveEntitlements: await ticketWorkViewerEntitlements(prisma, actorContext),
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
      sourceActor: actorContext,
      personDisplays: deps.personDisplays, channelId: thread.channel.id,
      organizationId: actorContext.tenant.organizationId, teamId: selectedTeamIdOf(actorContext.tenant),
      displayScope: messageDisplayScopeOf(actorContext),
      uoaIdentity: actorContext.actionContext.uoaIdentity,userId: actorContext.actor.actorId,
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

  app.delete('/api/v1/messaging/threads/:threadId/messages/:messageId', { config: { guest: true } },
    async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { threadId, messageId } = routeParams(request.params, 'threadId', 'messageId')
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      reachOf(actorContext.tenant),
      actorContext.actionContext.uoaIdentity,
      actorContext.actionContext.uoaTeamRoles,
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    // Only the author may delete a message, or a person their own ticket work
    // card in their agent DM, in their own session; `softDeleteMessage` decides.
    const result = await softDeleteMessage(prisma, {
      messageId,
      threadId: thread.id,
      userId: actorContext.actor.actorId,
      actorContext,
      personsOwnSession: isPersonsOwnSession(request, actorContext),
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
      sourceActor: actorContext,
      channelId: thread.channel.id,
      organizationId: actorContext.tenant.organizationId,
      personDisplays: deps.personDisplays,
      teamId: actorContext.tenant.teamId ?? null,
      displayScope: messageDisplayScopeOf(actorContext),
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
