import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import {
  AgentConversationRecordSchema,
  AgentConversationSummarySchema,
  AgentIdSchema,
  ChannelIdSchema,
  CHAT_MESSAGE_MAX_CHARS,
  detectSecrets,
  isAdminActor,
  PERSON_MESSAGE_AUTHORSHIP,
  RenameThreadBodySchema,
  SetConversationStartBodySchema,
  StartAgentConversationBodySchema,
  ThreadIdSchema,
} from '@nessie/schemas'
import {
  listAgentConversationsForUser,
  listAgentConversationSummariesForUser,
  loadConversationForUser,
  publishConversationUpdated,
  renameThreadForUser,
  setConversationStartForUser,
  startAgentConversation,
} from '@nessie/team-admin'

import { ListAgentConversationsQuerySchema } from '../contracts/agent-conversations.js'
import { ThreadMessageRecordSchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { refuseAgentsNotAllowedForMember } from '../lib/member-agent-allowance.js'
import { emitAuditEvent } from '../services/audit.js'
import { ConversationOpenerUnavailable } from '../services/message-agent-wake.js'
import { createThreadMessage } from '../services/message-create.js'
import { ChannelPostForbiddenError } from '../services/channel-posting-policy.js'
import { deliverCreatedMessage } from '../services/message-delivery.js'
import { mapMessageRecord } from '../services/message-read-model.js'
import { findThreadForUser } from '../services/message-read-state.js'
import type { RouteDeps } from './types.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'

/**
 * Conversations with an agent.
 *
 * The reads and writes over one idea: a conversation is a `Thread` whose
 * `agentId` names who it is with (docs/plans/2026-09-08-agent-conversations.md).
 * Every decision — who may see a thread, which threads are an agent's, where a
 * new one may start, what a title is — lives in `@nessie/team-admin` so the
 * assistant's tools reach the same answers; these handlers map outcomes to
 * status codes and nothing else.
 *
 * Path ids are UUID-guarded before they reach Prisma: a malformed id on a
 * `uuid` column raises inside the driver and answers 500, which both leaks the
 * shape of the query and hides a plain 404.
 */
export const registerAgentConversationRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const {
    prisma,
    realtimeHub,
    requireActorContext,
    requireUserActor,
    buildChannelRealtimeScopes,
    messageMemoryCaptureConfig,
  } = deps

  for (const summary of [false, true]) {
  app.get(summary ? '/api/v1/agents/:agentId/conversation-summaries' : '/api/v1/agents/:agentId/conversations',
    async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { agentId } = routeParams(request.params, 'agentId')
    if (!AgentIdSchema.safeParse(agentId).success) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const query = parseInput(ListAgentConversationsQuerySchema, request.query ?? {}, reply)
    if (!query) return reply

    const read = summary ? listAgentConversationSummariesForUser : listAgentConversationsForUser
    const page = await read(prisma, {
      uoaReadScope: requestUoaReadOf(actorContext),
      uoaReadDeps: deps.uoaReadDeps,
      sourceActor: actorContext,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      agentId,
      channelId: query.channelId,
      cursor: query.cursor,
      limit: query.limit,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      search: query.q,
      filter: { bound: query.bound, work: query.work, projectId: query.projectId },
      isOrganizationAdmin: isAdminActor(actorContext),
      userId: actorContext.actor.actorId,
    })
    // Null, not an empty page: an agent this person cannot see must not be
    // confirmed to exist by the shape of the answer.
    if (!page) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    return createApiResponse(
      summary ? AgentConversationSummarySchema.array().parse(page.data)
        : AgentConversationRecordSchema.array().parse(page.data),
      page.meta,
    )
  })
  }

  app.post('/api/v1/agents/:agentId/conversations', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { agentId } = routeParams(request.params, 'agentId')
    if (!AgentIdSchema.safeParse(agentId).success) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    // The oversized-body refusal comes before validation for the same reason it
    // does on `POST /api/v1/messaging/threads/:threadId/messages`: the client has to be able
    // to tell "too large, offer a file upload" from generic validation.
    const rawMessage =
      typeof request.body === 'object'
      && request.body !== null
      && 'message' in request.body
      && typeof request.body.message === 'string'
        ? request.body.message
        : null
    if (rawMessage !== null && rawMessage.length > CHAT_MESSAGE_MAX_CHARS) {
      reply.status(413).send({
        error: {
          code: 'MESSAGE_TOO_LARGE',
          message:
            `Message is ${rawMessage.length} characters; the chat limit is ${CHAT_MESSAGE_MAX_CHARS}.`
            + ' Send as a file instead.',
          limit: CHAT_MESSAGE_MAX_CHARS,
          length: rawMessage.length,
        },
      })
      return reply
    }

    const body = parseInput(StartAgentConversationBodySchema, request.body ?? {}, reply)
    if (!body) return reply

    // Validation trims to reject blank openers. For a keyed send the receipt
    // and message must agree on the exact text, including edge whitespace.
    const openingMessage = body.clientMessageId && rawMessage !== null ? rawMessage : body.message

    // Scanned before anything is written, so a pasted credential never creates
    // the thread either. The chat door is the authoritative boundary and this
    // is the same door under a different name.
    if (openingMessage && detectSecrets(openingMessage).length > 0) {
      sendApiError(
        reply,
        422,
        'SECRET_INTERCEPTED',
        'Nessie did not send this message because it contains a credential.'
        + ' Save it through Secrets instead.',
      )
      return reply
    }

    if (await refuseAgentsNotAllowedForMember(prisma, reply, actorContext, [agentId])) return reply

    const started = await startAgentConversation(prisma, {
      agentId,
      channelId: body.channelId,
      clientMessageId: body.clientMessageId,
      message: openingMessage,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      sourceActor: actorContext,
      startedByUserId: actorContext.actor.actorId,
      title: body.title,
    })
    if (started.kind === 'agent_not_found') {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }
    if (started.kind === 'thread_not_found') {
      return sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
    }
    if (started.kind === 'client_message_id_reused') {
      return sendApiError(reply, 409, 'CLIENT_MESSAGE_ID_REUSED',
        'This clientMessageId was already used for a different conversation request.', 'clientMessageId')
    }
    if (started.kind === 'no_room') {
      sendApiError(
        reply,
        409,
        'AGENT_CONVERSATION_NO_ROOM',
        'This agent is not in any channel you can post in. Add it to a channel first.',
      )
      return reply
    }
    if (started.kind === 'channel_not_allowed') {
      sendApiError(
        reply,
        403,
        'AGENT_CONVERSATION_CHANNEL_NOT_ALLOWED',
        'That channel is not one you can start a conversation with this agent in.',
      )
      return reply
    }

    let message: ReturnType<typeof mapMessageRecord> | null = null
    if (openingMessage) {
      try {
        const result = await postOpeningMessage({
          actorContext, agentId,
          body: { clientMessageId: body.clientMessageId, message: openingMessage },
          deps: {
            buildChannelRealtimeScopes, messageMemoryCaptureConfig,
            uoaIdentityDirectory: deps.uoaIdentityDirectory, prisma, realtimeHub,
          },
          log: request.log,
          threadId: started.thread.id,
          channelId: started.thread.channelId,
        })
        if (result.kind === 'thread_not_found') {
          return sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
        }
        if (result.kind === 'invalid_root' || result.kind === 'invalid_agent_mention') {
          return sendApiError(reply, 400, 'INVALID_OPENING_MESSAGE', 'The opening message could not be posted.')
        }
        if (result.kind === 'replayed') {
          // Message keys are unique per thread, including sends through the ordinary composer.
          const row = result.message
          if (row.deletedAt) return sendApiError(reply, 404, 'MESSAGE_NOT_FOUND', 'Message not found')
          const receipt = await prisma.agentConversationStartReceipt.findUnique({
            where: { threadId: started.thread.id }, select: { messageId: true },
          })
          if (receipt?.messageId !== row.id || row.userId !== actorContext.actor.actorId || row.role !== 'user' || row.rootMessageId !== null
            || row.threadId !== started.thread.id || (!row.editedAt && row.content !== openingMessage)) {
            return sendApiError(reply, 409, 'MESSAGE_SEND_CONFLICT', 'This send key belongs to another message.')
          }
        }
        message = mapMessageRecord(result.message, 0)
      } catch (error) {
        if (error instanceof ConversationOpenerUnavailable) {
          return sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
        }
        if (error instanceof ChannelPostForbiddenError) {
          return sendApiError(reply, 403, 'CHANNEL_READ_ONLY', error.message)
        }
        throw error
      }
    }

    const conversation = await loadConversationForUser(prisma, {
      sourceActor: actorContext,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      threadId: started.thread.id,
      userId: actorContext.actor.actorId,
    })
    if (!conversation) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    // Only a bare start can mean "you already have an empty conversation".
    // An opener replay confirms its message and must never trigger that notice.
    return reply.code(started.kind === 'created' ? 201 : 200).send(
      createApiResponse({
        conversation: AgentConversationRecordSchema.parse(conversation),
        message: message ? ThreadMessageRecordSchema.parse(message) : null,
        reused: started.kind === 'reused',
      }),
    )
  })

  app.patch('/api/v1/agents/threads/:threadId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { threadId } = routeParams(request.params, 'threadId')
    if (!ThreadIdSchema.safeParse(threadId).success) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const body = parseInput(RenameThreadBodySchema, request.body, reply)
    if (!body) return reply

    const outcome = await renameThreadForUser(prisma, {
      isOrganizationAdmin: isAdminActor(actorContext),
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      threadId,
      title: body.title,
      userId: actorContext.actor.actorId,
    })
    if (outcome.kind === 'not_found') {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    if (outcome.kind === 'title_fixed') {
      sendApiError(
        reply,
        400,
        'THREAD_TITLE_FIXED',
        'This is the channel’s own thread and takes the channel’s name.'
        + ' Rename the channel instead.',
      )
      return reply
    }
    if (outcome.kind === 'forbidden') {
      sendApiError(
        reply,
        403,
        'FORBIDDEN',
        'Only whoever started this conversation, or someone who manages the channel, can rename it.',
      )
      return reply
    }

    const conversation = await loadConversationForUser(prisma, {
      sourceActor: actorContext,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      threadId: outcome.threadId,
      userId: actorContext.actor.actorId,
    })
    if (!conversation) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    // The room's other open screens — this person's other devices included —
    // learn the new name the way they learn the model's: a content-free event,
    // then their own entitled read. A dropped announcement costs a refresh.
    await publishConversationUpdated(realtimeHub, {
      agentId: conversation.agentId,
      channelId: conversation.channel.id,
      threadId: conversation.id,
    }).catch((error: unknown) => {
      request.log.error({ err: error, threadId }, '[conversations] conversation.updated publish failed')
    })
    return createApiResponse(AgentConversationRecordSchema.parse(conversation))
  })

  // The reader's own choice for one agent DM: pressing its entry opens the
  // latest conversation instead of the home. The switch on the home writes it;
  // the rule is `setConversationStartForUser`.
  app.patch('/api/v1/agents/channels/:channelId/conversation-start', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { channelId } = routeParams(request.params, 'channelId')
    if (!ChannelIdSchema.safeParse(channelId).success) {
      sendApiError(reply, 404, 'CHANNEL_MEMBER_NOT_FOUND', 'Channel membership not found')
      return reply
    }
    const body = parseInput(SetConversationStartBodySchema, request.body, reply)
    if (!body) return reply

    const outcome = await setConversationStartForUser(prisma, {
      channelId,
      organizationId: actorContext.tenant.organizationId,
      startWithLatestConversation: body.startWithLatestConversation,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    if (outcome.kind === 'not_found') {
      sendApiError(reply, 404, 'CHANNEL_MEMBER_NOT_FOUND', 'Channel membership not found')
      return reply
    }
    if (outcome.kind === 'not_agent_dm') {
      sendApiError(
        reply,
        409,
        'CHANNEL_NOT_AGENT_DM',
        'Only a direct message with an agent has conversations to start with.',
      )
      return reply
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'channel.updated',
      resourceId: channelId,
      resourceType: 'channel',
      outcome: 'success',
      metadata: {
        setting: 'conversation_start',
        startWithLatestConversation: outcome.startWithLatestConversation,
      },
    })
    return createApiResponse({ startWithLatestConversation: outcome.startWithLatestConversation })
  })

  app.get('/api/v1/agents/threads/:threadId/conversation', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { threadId } = routeParams(request.params, 'threadId')
    if (!ThreadIdSchema.safeParse(threadId).success) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }

    const conversation = await loadConversationForUser(prisma, {
      sourceActor: actorContext,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      threadId,
      userId: actorContext.actor.actorId,
    })
    // The same words the other thread reads use, so an id confirms nothing —
    // including for a General thread of a room with no agent in it.
    if (!conversation) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    return createApiResponse(AgentConversationRecordSchema.parse(conversation))
  })
}

/**
 * The opening message, posted as the person and dispatched exactly as
 * `POST /api/v1/messaging/threads/:threadId/messages` dispatches: `createThreadMessage`
 * commits the keyed message and agent wake together. Only the creating
 * request calls `deliverCreatedMessage` to announce the committed send.
 */
const postOpeningMessage = async (input: {
  agentId: string
  actorContext: Parameters<typeof deliverCreatedMessage>[1]['actorContext']
  body: { clientMessageId?: string | undefined; message: string }
  channelId: string
  deps: Parameters<typeof deliverCreatedMessage>[0] & Pick<RouteDeps, 'uoaIdentityDirectory'>
  log: Parameters<typeof deliverCreatedMessage>[1]['log']
  threadId: string
}): ReturnType<typeof createThreadMessage> => {
  const { actorContext, body, deps, threadId } = input
  const thread = await findThreadForUser(
    deps.prisma,
    threadId,
    actorContext.actor.actorId,
    actorContext.tenant.organizationId,
    selectedTeamIdOf(actorContext.tenant),
    actorContext.actionContext.uoaIdentity,
    actorContext.actionContext.uoaTeamRoles,
    actorContext,
  )
  if (!thread || thread.channelId !== input.channelId) return { kind: 'thread_not_found' }

  const result = await createThreadMessage(deps.prisma, {
    identityDirectory: deps.uoaIdentityDirectory,
    // The opening line is typed into the "New conversation" composer.
    authorship: PERSON_MESSAGE_AUTHORSHIP,
    openingAgentId: input.agentId.toLowerCase(),
    actorContext,
    content: body.message,
    threadId: thread.id,
    userId: actorContext.actor.actorId,
    ...(body.clientMessageId ? { clientMessageId: body.clientMessageId } : {}),
  })
  if (result.kind === 'created') {
    await deliverCreatedMessage(deps, { actorContext, log: input.log, result, thread })
  }
  return result
}
