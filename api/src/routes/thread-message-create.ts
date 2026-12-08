import { admitTicketReference, TicketReferenceUnavailable } from './ticket-reference.js'
import { admitInvestigation, InvestigationRefused } from './message-investigation.js'
import { admitWireframeMessageContext } from './wireframe-message-context.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { KelpieError, listKelpieDevices, resolveKelpieOwner } from '@nessie/runtime/kelpie'

import {
  CHAT_MESSAGE_MAX_CHARS,
  detectSecrets,
  readInvestigation,
  readTicketReference,
  ticketWorkThreadRefOf,
  isAdminActor,
  parseAgentId,
  parseUserId,
  PERSON_MESSAGE_AUTHORSHIP,
  WireframeAuthoringContextSchema,
} from '@nessie/schemas'
import {
  canPostInTicketWorkThread,
  findTicketWorkThread,
  loadTicketWorkThreadGate,
  TICKET_WORK_THREAD_READ_ONLY_SENTENCE,
} from '@nessie/team-admin'
import { CreateThreadMessageBodySchema, ThreadMessageRecordSchema } from '../contracts/messaging.js'
import { projectMessageAuthors } from '../services/message-author-display.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { canSendDirectText } from '../services/direct-text-recipient.js'
import { createThreadMessage, messageEmbeddingForSender } from '../services/message-create.js'
import { ChannelPostForbiddenError } from '../services/channel-posting-policy.js'
import { deliverCreatedMessage } from '../services/message-delivery.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import { assertRunCreditBudgetAuthorizer } from '../services/run-credit-budget-authorization.js'
import {
  mapMessageRecord,
  mapMessageRecordWithAttachments,
} from '../services/message-read-model.js'
import { findThreadForUser } from '../services/message-read-state.js'
import { ticketWorkViewerEntitlements } from '../services/ticket-work-viewer.js'
import { sendAnnouncementAudienceError } from './announcement-audience-errors.js'
import type { RouteDeps } from './types.js'

/** The one answer a person gets when what they sent carries a credential. */
export const SECRET_INTERCEPTED_MESSAGE =
  'Nessie did not send this message because it contains a credential. Save it through Secrets instead.'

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
        await assertRunCreditBudgetAuthorizer(prisma, actorContext, { assuranceResolver: deps.uoaAssuranceResolver })
      } catch (error) {
        if (error instanceof UoaBillingError) {
          sendApiError(reply, error.statusCode, error.code, error.message)
          return reply
        }
        throw error
      }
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
      actorContext,
    )
    if (!thread) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    if (body.directTextRecipientId
      && !await canSendDirectText(prisma, actorContext, thread.id, body.directTextRecipientId)) {
      return sendApiError(reply, 403, 'DIRECT_TEXT_UNAVAILABLE', 'This direct conversation is unavailable.')
    }
    if (body.wireframeContext) {
      if (body.rootMessageId || body.alsoSendToChannel || body.attachmentIds?.length) {
        sendApiError(reply, 400, 'DESIGN_AUTHORING_CONTEXT_INVALID', 'Send edits directly in the editor conversation.')
        return reply
      }
      const admitted = await admitWireframeMessageContext(deps, actorContext, thread.id, body.wireframeContext, reply)
      if (!admitted) return reply
    }
    if (body.kelpieDeviceId) {
      try {
        const owner = await resolveKelpieOwner(prisma, actorContext, { assuranceResolver: deps.uoaAssuranceResolver })
        const devices = await listKelpieDevices(prisma, owner)
        if (!devices.some(device => device.id === body.kelpieDeviceId)) {
          throw new KelpieError('KELPIE_NOT_FOUND', 404, 'That Kelpie browser is not available on your account.')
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
    const workViewer = {
      userId: actorContext.actor.actorId,
      isOrganizationAdmin: isAdminActor(actorContext),
      ...(workThread ? { liveEntitlements: await ticketWorkViewerEntitlements(prisma, actorContext) } : {}),
    }
    const workReferenceGate = workThread && body.ticketReference ? await loadTicketWorkThreadGate(prisma, {
      ...workViewer, threadId, organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant), uoaIdentity: actorContext.actionContext.uoaIdentity,
    }) : null
    if (workThread && !(body.ticketReference ? workReferenceGate?.viewerCanPost
      : await canPostInTicketWorkThread(prisma, { ...workViewer, thread: workThread }))) {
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
      sendApiError(reply, 422, 'SECRET_INTERCEPTED', SECRET_INTERCEPTED_MESSAGE)
      return reply
    }

    // Idempotency key: the body field wins, the `Idempotency-Key` header is the
    // transport-level spelling of the same thing. Either way it scopes to this
    // thread, so one draft retried cannot become two messages.
    const headerKey = request.headers['idempotency-key']
    const clientMessageId =
      body.clientMessageId
      ?? (typeof headerKey === 'string' && headerKey.trim().length > 0
        ? headerKey.trim().slice(0, 200)
        : undefined)

    if (body.investigation && (!body.content?.trim() || body.content.length > 1000
      || body.alsoSendToChannel || body.attachmentIds?.length || body.wireframeContext || body.explicitGoalIntent
      || body.requiresConfirmation || actorContext.actor.actorType !== 'user')) {
      sendApiError(reply, 400, 'INVALID_INVESTIGATION', 'Ask a question about one item in its reply thread.')
      return reply
    }
    const ticketReference = body.ticketReference
    // Old ticket cards posted a plain top-level message with this reserved send-key
    // format. Fail closed during rollout instead of answering an unrelated parked card.
    if (!ticketReference && /^ticket:[a-f0-9]{64}$/.test(clientMessageId ?? '')) {
      return sendApiError(reply, 409, 'TICKET_REFERENCE_REQUIRED', 'Refresh the conversation before sending these tickets.')
    }
    if (ticketReference && (!body.rootMessageId || !clientMessageId || !body.content?.trim()
      || actorContext.actor.actorType !== 'user' || body.agentMentions?.length || body.attachmentIds?.length
      || body.alsoSendToChannel || body.requiresConfirmation || body.investigation || body.creditBudgetIntent
      || body.explicitGoalIntent || body.wireframeContext || body.kelpieDeviceId
      || body.nativeBrowserClientId || body.nativeBrowserInstallationId)) {
      return sendApiError(reply, 400, 'INVALID_TICKET_REFERENCE', 'Send the selected tickets in their original reply thread.')
    }
    if (ticketReference && !workThread && ticketWorkThreadRefOf(thread.metadata)) {
      return sendApiError(reply, 409, 'TICKET_REFERENCE_UNAVAILABLE', 'The selected tickets are no longer available in this conversation.')
    }
    const ticketWorkSteer = Boolean(workThread)
    const selection = body.investigation
    const admitEvidence = selection ? () => admitInvestigation(deps, actorContext, {
      selection, channelId: thread.channel.id, threadId: thread.id,
      rootMessageId: body.rootMessageId, pagedEvidence: body.pagedEvidence,
    }, reply) : undefined

    let result
    try {
      result = await createThreadMessage(prisma, {
        identityDirectory:deps.uoaIdentityDirectory,
        humanAuthority: deps.humanAuthority,
      // A signed-in session's composer send — the web admin, the desktop shell
      // and the iOS/Android WebView all post here. Session tokens only: agent
      // and voice credentials are refused on this route by the auth hook.
      authorship: PERSON_MESSAGE_AUTHORSHIP,
      actorContext,
      ...(body.creditBudgetIntent ? { creditBudgetIntent: body.creditBudgetIntent } : {}),
      ...(admitEvidence ? { admitInvestigation: admitEvidence } : {}),
      ...(ticketReference ? { admitTicketReference: () => admitTicketReference(deps, actorContext, {
        intent: ticketReference, channelId: thread.channel.id, threadId, rootMessageId: body.rootMessageId,
        ...(workThread ? { work: { agentId: workThread.agentId, projectId: workThread.projectId,
          wakes: workReferenceGate?.messageOutcome === 'wakes' } } : {}),
      }) } : {}),
      ...(body.explicitGoalIntent ? { explicitGoalIntent: true as const } : {}),
      ...(body.wireframeContext ? { wireframeContext: body.wireframeContext } : {}),
      ...(body.kelpieDeviceId ? { kelpieDeviceId: body.kelpieDeviceId } : {}),
      ...(body.nativeBrowserClientId ? { nativeBrowserClientId: body.nativeBrowserClientId } : {}),
      ...(body.nativeBrowserInstallationId ? { nativeBrowserInstallationId: body.nativeBrowserInstallationId } : {}),
      ...(ticketWorkSteer ? { ticketWorkSteer: true as const } : {}),
      content,
      attachmentIds: body.attachmentIds,
      threadId: thread.id,
      userId: actorContext.actor.actorId,
      ...(clientMessageId ? { clientMessageId } : {}),
      rootMessageId: body.rootMessageId,
      alsoSendToChannel: body.alsoSendToChannel,
      requiresConfirmation: body.requiresConfirmation,
      directTextRecipientId: body.directTextRecipientId,
      channelMentionUserIds: body.channelMentionUserIds,
      agentMentions: body.agentMentions?.map((mention) => ({
        agentId: parseAgentId(mention.agentId),
        ...(mention.principalUserId
          ? { principalUserId: parseUserId(mention.principalUserId) }
          : {}),
        type: mention.type,
      })),
      embedding: body.directTextRecipientId ? undefined : messageEmbeddingForSender(sharedModelClient, actorContext),
      })
    } catch (error) {
      if (error instanceof TicketReferenceUnavailable) {
        return sendApiError(reply, 409, 'TICKET_REFERENCE_UNAVAILABLE', 'The selected tickets are no longer available in this conversation.')
      }
      if (error instanceof InvestigationRefused) return reply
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
      if (JSON.stringify(readTicketReference(originalMetadata)) !== JSON.stringify(ticketReference)
        || (ticketReference && result.message.rootMessageId !== body.rootMessageId)) {
        return sendApiError(reply, 409, 'MESSAGE_INTENT_CONFLICT', 'This send refers to a different ticket selection.')
      }
      const originalEvidence = readInvestigation(originalMetadata)
      const samePage = !body.pagedEvidence
        || JSON.stringify(originalEvidence?.pagedResult) === JSON.stringify(body.pagedEvidence.result)
      if (!samePage || JSON.stringify(originalEvidence?.selection) !== JSON.stringify(body.investigation)) {
        sendApiError(reply, 409, 'MESSAGE_INTENT_CONFLICT', 'This send refers to different evidence.')
        return reply
      }
      const originalKelpieDevice = typeof originalMetadata === 'object' && originalMetadata !== null
        && !Array.isArray(originalMetadata) ? originalMetadata.kelpieDeviceId : undefined
      const originalBrowserClient = typeof originalMetadata === 'object' && originalMetadata !== null
        && !Array.isArray(originalMetadata) ? originalMetadata.nativeBrowserClientId : undefined
      const originalInstallation = typeof originalMetadata === 'object' && originalMetadata !== null
        && !Array.isArray(originalMetadata) ? originalMetadata.nativeBrowserInstallationId : undefined
      if (originalKelpieDevice !== body.kelpieDeviceId || originalBrowserClient !== body.nativeBrowserClientId
        || originalInstallation !== body.nativeBrowserInstallationId) {
        sendApiError(reply, 409, 'MESSAGE_INTENT_CONFLICT',
          'This send already exists with a different Kelpie browser. Check the conversation before sending again.')
        return reply
      }
      const originalWireframe = typeof originalMetadata === 'object' && originalMetadata !== null
        && !Array.isArray(originalMetadata) ? originalMetadata.wireframeContext : undefined
      const originalIntent = WireframeAuthoringContextSchema.safeParse(originalWireframe)
      const nextIntent = body.wireframeContext
      const sameWireframeIntent = originalWireframe === undefined && nextIntent === undefined
        || originalIntent.success && nextIntent !== undefined
          && originalIntent.data.pageId === nextIntent.pageId
          && originalIntent.data.kind === nextIntent.kind
          && originalIntent.data.path === nextIntent.path
          && originalIntent.data.shareEdits === nextIntent.shareEdits
      if (!sameWireframeIntent) {
        sendApiError(reply, 409, 'MESSAGE_INTENT_CONFLICT', 'This send already exists with a different document or page.')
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
            await mapMessageRecordWithAttachments(prisma, result.message, {
              sourceActor: actorContext,
              personDisplays: deps.personDisplays, channelId: thread.channel.id,
              organizationId: actorContext.tenant.organizationId,teamId: selectedTeamIdOf(actorContext.tenant),
              uoaIdentity: actorContext.actionContext.uoaIdentity,userId:actorContext.actor.actorId,
            }),
          ),
          pendingAgentInvites: result.pendingAgentInvites,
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
        ticketWorkThread: ticketWorkSteer },
    )

    return reply.code(201).send(
      createApiResponse({
        message: ThreadMessageRecordSchema.parse(
          (await projectMessageAuthors(prisma, [mapMessageRecord(result.message, result.linkedAttachmentCount)], {
            organizationId:actorContext.tenant.organizationId,teamId:selectedTeamIdOf(actorContext.tenant),
            uoaIdentity:actorContext.actionContext.uoaIdentity,
          },deps.personDisplays))[0],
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
