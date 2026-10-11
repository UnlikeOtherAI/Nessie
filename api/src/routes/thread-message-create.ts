import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { KelpieError, listKelpieDevices, resolveKelpieOwner } from '@nessie/runtime/kelpie'

import {
  CHAT_MESSAGE_MAX_CHARS,
  BrowserTargetReferenceSchema,
  browserTargetKey,
  detectSecrets,
  isAdminActor,
  parseAgentId,
  parseUserId,
  PERSON_MESSAGE_AUTHORSHIP,
} from '@nessie/schemas'
import {
  canPostInTicketWorkThread,
  findTicketWorkThread,
  TICKET_WORK_THREAD_READ_ONLY_SENTENCE,
} from '@nessie/team-admin'
import { CreateThreadMessageBodySchema, ThreadMessageRecordSchema } from '../contracts/messaging.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createThreadMessage, messageEmbeddingForSender } from '../services/message-create.js'
import { ChannelPostForbiddenError } from '../services/channel-posting-policy.js'
import { deliverCreatedMessage } from '../services/message-delivery.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import { assertRunCreditBudgetAuthorizer } from '../services/run-credit-budget-authorization.js'
import { assertBrowserSelection } from '../services/browser-inventory.js'
import {
  mapMessageRecord,
  mapMessageRecordWithAttachments,
} from '../services/message-read-model.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { sendAnnouncementAudienceError } from './announcement-audience-errors.js'
import type { RouteDeps } from './types.js'

export const registerCreateThreadMessageRoute = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const {
    prisma,
    realtimeHub,
    requireActorContext,
    buildChannelRealtimeScopes,
    messageMemoryCaptureConfig,
    sharedModelClient,
  } = deps

  app.post('/api/threads/:threadId/messages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    // Guard oversized chat bodies before Zod validation so the client can
    // distinguish "too large, offer file upload" from generic validation.
    const rawContent =
      typeof request.body === 'object'
      && request.body !== null
      && 'content' in request.body
      && typeof (request.body as { content: unknown }).content === 'string'
        ? (request.body as { content: string }).content
        : null
    if (rawContent !== null && rawContent.length > CHAT_MESSAGE_MAX_CHARS) {
      reply.status(413).send({
        error: {
          code: 'MESSAGE_TOO_LARGE',
          message:
            `Message is ${rawContent.length} characters; the chat limit is ${CHAT_MESSAGE_MAX_CHARS}.`
            + ' Send as a file instead.',
          limit: CHAT_MESSAGE_MAX_CHARS,
          length: rawContent.length,
        },
      })
      return reply
    }

    const body = parseInput(CreateThreadMessageBodySchema, request.body, reply)
    if (!body) {
      return reply
    }
    if (body.creditBudgetIntent) {
      try {
        await assertRunCreditBudgetAuthorizer(prisma, actorContext)
      } catch (error) {
        if (error instanceof UoaBillingError) {
          sendApiError(reply, error.statusCode, error.code, error.message)
          return reply
        }
        throw error
      }
    }

    const { threadId } = request.params as { threadId: string }
    const headerKey = request.headers['idempotency-key']
    const clientMessageId = body.clientMessageId
      ?? (typeof headerKey === 'string' && headerKey.trim().length > 0 ? headerKey.trim().slice(0, 200) : undefined)
    const thread = await findThreadForUser(
      prisma,
      threadId,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      selectedTeamIdOf(actorContext.tenant),
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    if (body.kelpieDeviceId || body.browserTarget) {
      try {
        // A retry reads the original immutable intent below; it neither grants
        // new access nor dispatches again when the selected target went offline.
        const alreadySent = body.browserTarget && clientMessageId ? await prisma.message.findFirst({
          where: { threadId: thread.id, clientMessageId, userId: actorContext.actor.actorId, role: 'user' },
          select: { id: true },
        }) : null
        if (body.browserTarget && !alreadySent) {
          await assertBrowserSelection(prisma, actorContext, thread.id, body.browserTarget)
        }
        if (body.kelpieDeviceId) {
          const owner = await resolveKelpieOwner(prisma, actorContext)
          const devices = await listKelpieDevices(prisma, owner)
          if (!devices.some(device => device.id === body.kelpieDeviceId)) {
            throw new KelpieError('KELPIE_NOT_FOUND', 404, 'That Kelpie browser is not available on your account.')
          }
        }
      } catch (error) {
        if (!(error instanceof KelpieError)) throw error
        sendApiError(reply, error.statusCode, error.code, error.message)
        return reply
      }
    }

    // A ticket's work thread: only people who can edit its board write there,
    // asked live on every post, because what they write steers the agent's
    // work (docs/standards/ticket-work.md → "The work thread").
    const workThread = await findTicketWorkThread(prisma, thread.id)
    if (body.explicitGoalIntent && (actorContext.actor.actorType !== 'user'
      || thread.agentId === null || body.rootMessageId || workThread
      || !body.content?.trim() || body.alsoSendToChannel || body.requiresConfirmation)) {
      sendApiError(reply, 400, 'GOAL_INTENT_UNAVAILABLE',
        'Set goal requires a signed-in person posting to an agent conversation.')
      return reply
    }
    if (workThread && !(await canPostInTicketWorkThread(prisma, {
      thread: workThread,
      userId: actorContext.actor.actorId,
      // The request's own UOA-verified role, not a local row that may lag it.
      isOrganizationAdmin: isAdminActor(actorContext),
    }))) {
      sendApiError(reply, 403, 'TICKET_WORK_THREAD_READ_ONLY', TICKET_WORK_THREAD_READ_ONLY_SENTENCE)
      return reply
    }

    // Attachment-only posts carry no text; the stored message content is the
    // empty string and the attachments are the payload.
    const content = body.content ?? ''
    const detectedSecrets = detectSecrets(content)
    if (detectedSecrets.length > 0) {
      // This is deliberately before message creation, memory capture, model
      // dispatch, websocket previews, and any application logging of content.
      // The client uses the same structural scanner, but the server remains
      // the authoritative containment boundary for pasted or bypassed input.
      sendApiError(
        reply,
        422,
        'SECRET_INTERCEPTED',
        'Nessie did not send this message because it contains a credential. Save it through Secrets instead.',
      )
      return reply
    }

    // Idempotency key: the body field wins, the `Idempotency-Key` header is the
    // transport-level spelling of the same thing. Either way it scopes to this
    // thread, so one draft retried cannot become two messages.
    let result
    try {
      result = await createThreadMessage(prisma, {
      // A signed-in session's composer send — the web admin, the desktop shell
      // and the iOS/Android WebView all post here. Session tokens only: agent
      // and voice credentials are refused on this route by the auth hook.
      authorship: PERSON_MESSAGE_AUTHORSHIP,
      actorContext,
      ...(body.creditBudgetIntent ? { creditBudgetIntent: body.creditBudgetIntent } : {}),
      ...(body.explicitGoalIntent ? { explicitGoalIntent: true as const } : {}),
      ...(body.kelpieDeviceId ? { kelpieDeviceId: body.kelpieDeviceId } : {}),
      ...(body.browserTarget ? { browserTarget: body.browserTarget } : {}),
      ...(workThread ? { ticketWorkSteer: true as const } : {}),
      content,
      attachmentIds: body.attachmentIds,
      threadId: thread.id,
      userId: actorContext.actor.actorId,
      ...(clientMessageId ? { clientMessageId } : {}),
      rootMessageId: body.rootMessageId,
      alsoSendToChannel: body.alsoSendToChannel,
      requiresConfirmation: body.requiresConfirmation,
      agentMentions: body.agentMentions?.map((mention) => ({
        agentId: parseAgentId(mention.agentId),
        ...(mention.principalUserId
          ? { principalUserId: parseUserId(mention.principalUserId) }
          : {}),
        type: mention.type,
      })),
      embedding: messageEmbeddingForSender(sharedModelClient, actorContext),
      })
    } catch (error) {
      if (error instanceof ChannelPostForbiddenError) {
        sendApiError(reply, 403, 'CHANNEL_READ_ONLY', error.message)
        return reply
      }
      if (sendAnnouncementAudienceError(reply, error)) return reply
      throw error
    }

    if (result.kind === 'thread_not_found') {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    if (result.kind === 'invalid_root') {
      sendApiError(
        reply,
        400,
        'INVALID_ROOT_MESSAGE',
        'rootMessageId must reference a top-level message in this thread',
      )
      return reply
    }
    if (result.kind === 'replayed') {
      // A transport retry keeps the original immutable intent. Reusing its
      // idempotency key with different intent cannot retrofit a Goal request
      // onto an already queued ordinary message, or discard one.
      if (result.message.threadId !== thread.id || result.message.role !== 'user'
        || result.message.userId !== actorContext.actor.actorId) {
        sendApiError(reply, 409, 'MESSAGE_SEND_CONFLICT', 'This send key belongs to another message.')
        return reply
      }
      const originalMetadata = result.message.metadata
      const originalKelpieDevice = typeof originalMetadata === 'object' && originalMetadata !== null
        && !Array.isArray(originalMetadata) ? originalMetadata.kelpieDeviceId : undefined
      if (originalKelpieDevice !== body.kelpieDeviceId) {
        sendApiError(reply, 409, 'MESSAGE_INTENT_CONFLICT',
          'This send already exists with a different Kelpie browser. Check the conversation before sending again.')
        return reply
      }
      const originalBrowser = typeof originalMetadata === 'object' && originalMetadata !== null
        && !Array.isArray(originalMetadata) ? originalMetadata.browserTarget : undefined
      const parsedBrowser = originalBrowser === undefined ? undefined
        : BrowserTargetReferenceSchema.safeParse(originalBrowser)
      const originalKey = parsedBrowser?.success ? browserTargetKey(parsedBrowser.data) : undefined
      const requestedKey = body.browserTarget ? browserTargetKey(body.browserTarget) : undefined
      if (parsedBrowser && !parsedBrowser.success || originalKey !== requestedKey) {
        sendApiError(reply, 409, 'MESSAGE_INTENT_CONFLICT',
          'This send already exists with a different browser. Check the conversation before sending again.')
        return reply
      }
      const originalGoalIntent = typeof originalMetadata === 'object' && originalMetadata !== null
        && !Array.isArray(originalMetadata)
        && (originalMetadata as Record<string, unknown>).explicitGoalIntent === true
      if (originalGoalIntent !== (body.explicitGoalIntent === true)) {
        sendApiError(reply, 409, 'MESSAGE_INTENT_CONFLICT',
          'This send already exists with a different Set goal choice. Check the conversation before sending again.')
        return reply
      }
      // The first attempt already created this message, linked its attachments,
      // alerted, pushed and dispatched. Replaying those would double every one
      // of them, so the retry only gets the message back.
      return reply.code(200).send(
        createApiResponse({
          message: ThreadMessageRecordSchema.parse(
            await mapMessageRecordWithAttachments(prisma, result.message),
          ),
          pendingAgentInvites: [],
        }),
      )
    }
    if (result.kind === 'invalid_agent_mention') {
      sendApiError(
        reply,
        400,
        'INVALID_AGENT_MENTION',
        'That agent is not available in this channel',
      )
      return reply
    }

    // Announce the committed message and capture memory through the same
    // post-commit service as voice and conversation opening. Its agent wake
    // and attachment links already committed with the message.
    await deliverCreatedMessage(
      { buildChannelRealtimeScopes, messageMemoryCaptureConfig, prisma, realtimeHub },
      { actorContext, log: request.log, result, thread,
        ticketWorkThread: workThread !== null },
    )

    return reply.code(201).send(
      createApiResponse({
        message: ThreadMessageRecordSchema.parse(
          mapMessageRecord(result.message, result.linkedAttachmentCount),
        ),
        pendingAgentInvites: result.pendingAgentInvites,
        // Present only when this message named its conversation (the first
        // top-level message in a still-unnamed agent thread). Additive: every
        // other send omits it, and a client that ignores it is not wrong — the
        // thread row carries the same title on its next read.
        ...(result.conversationTitle ? { conversationTitle: result.conversationTitle } : {}),
      }),
    )
  })
}
