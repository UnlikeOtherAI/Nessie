import type { FastifyInstance, RouteShorthandOptions } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import {
  VoiceAssistantRepliesQuerySchema,
  VoiceAssistantRepliesResponseSchema,
  VoiceSendToAssistantRequestSchema,
  VoiceSendToAssistantResponseSchema,
} from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readAssistantReplies, sendVoiceHandoff } from '../services/voice/voice-handoff.js'
import { requireActiveSession } from '../services/voice/voice-session.js'
import { sendVoiceError } from './voice-route-errors.js'

import type { RouteDeps } from './types.js'

/**
 * The call's conversation bridge: handing work to the assistant, and hearing
 * back.
 *
 * A live call answers in seconds; a real run takes minutes. `pa_send` is the
 * seam between the two — it posts what the person asked for as an ordinary
 * message in the call's own DM, and the reply is spoken later as its own turn.
 *
 * Both routes exist because the *native* client cannot use the generic message
 * routes: the voice-scoped device credential is refused there on purpose, so a
 * stolen phone token cannot write to an arbitrary thread. These are the narrow
 * equivalents, and what makes the scope real is that the thread is never named
 * by the caller — it is the one the call was minted against.
 *
 * Nothing here adds authority. The message is written as the person, through
 * the same `createThreadMessage` + `deliverCreatedMessage` path the composer
 * uses, so approvals, policy and disclosure all apply unchanged; and the reply
 * poll is an ordinary viewer-entitled read.
 */
export const registerVoiceConversationRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  /** The voice-credential scope marker, granted by the subsystem's front door. */
  duringACall: RouteShorthandOptions,
): void => {
  const {
    buildChannelRealtimeScopes,
    messageMemoryCaptureConfig,
    prisma,
    realtimeHub,
    requireActorContext,
    requireUserActor,
    sharedModelClient,
  } = deps

  /**
   * Hands a spoken request to the assistant's own longer-running self.
   *
   * The `rootMessageId` in the answer is where to listen: a run triggered by a
   * top-level message replies *into that message's reply thread*, so the
   * hand-off's own id is the anchor for everything that follows it.
   */
  app.post('/api/voice/sessions/:sessionId/pa-send', duringACall, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const { sessionId } = request.params as { sessionId: string }

    const body = parseInput(VoiceSendToAssistantRequestSchema, request.body ?? {}, reply)
    if (!body) return reply

    try {
      const session = await requireActiveSession(prisma, {
        organizationId: actorContext.tenant.organizationId,
        sessionId,
        userId: actorContext.actor.actorId,
      })

      // Gemini retries a tool call it did not see answered, so the provider's
      // own call id arrives as the transport spelling of an idempotency key —
      // exactly as it does on the generic route.
      const headerKey = request.headers['idempotency-key']
      const clientMessageId =
        typeof headerKey === 'string' && headerKey.trim().length > 0
          ? headerKey.trim().slice(0, 200)
          : undefined

      const sent = await sendVoiceHandoff({ buildChannelRealtimeScopes, messageMemoryCaptureConfig,
        prisma, realtimeHub, sharedModelClient, identityDirectory: deps.uoaIdentityDirectory }, {
        actorContext, session, text: body.text, log: request.log,
        ...(clientMessageId ? { clientMessageId } : {}),
      })
      return reply.code(sent.replayed ? 200 : 201).send(createApiResponse(
        VoiceSendToAssistantResponseSchema.parse({ messageId: sent.messageId, rootMessageId: sent.rootMessageId })))
    } catch (error) {
      return sendVoiceError(reply, error) ?? Promise.reject(error)
    }
  })

  /**
   * What the assistant has said since a hand-off.
   *
   * Polled rather than streamed, deliberately: a run that consumed a
   * privileged source has its live lane cut structurally, so the thread stream
   * can silently never deliver the very answer this call is waiting for. A
   * viewer-entitled read always answers correctly — with the reply when the
   * caller may see it, and without it when they may not.
   */
  app.get('/api/voice/sessions/:sessionId/replies', duringACall, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { sessionId } = request.params as { sessionId: string }

    const query = parseInput(VoiceAssistantRepliesQuerySchema, request.query ?? {}, reply)
    if (!query) return reply

    try {
      const session = await requireActiveSession(prisma, {
        organizationId: actorContext.tenant.organizationId,
        sessionId,
        userId: actorContext.actor.actorId,
      })

      // Scoped to the call's thread, so `after` cannot be used to read the
      // position of a message in a conversation this call is not part of.
      const anchor = await prisma.message.findFirst({
        where: { id: query.after, threadId: session.threadId },
        select: { createdAt: true, id: true, rootMessageId: true },
      })
      if (!anchor) {
        return sendApiError(reply, 404, 'VOICE_REPLY_ANCHOR_NOT_FOUND', 'Message not found.')
      }

      const replies = await readAssistantReplies(prisma, {
        anchor,
        organizationId: actorContext.tenant.organizationId,
        threadId: session.threadId,
        viewerUserId: actorContext.actor.actorId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity,
        sourceActor: actorContext, personDisplays: deps.personDisplays,
      })

      return createApiResponse(VoiceAssistantRepliesResponseSchema.parse({ replies }))
    } catch (error) {
      return sendVoiceError(reply, error) ?? Promise.reject(error)
    }
  })
}
