import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import { loadCommsConversationAccess } from '../services/comms/access.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { CommsSectionDeps } from '../deps.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const InputSchema = z.object({ expectedRevision: z.number().int().positive() }).strict()

export const registerCustomerCommsDispositionRoutes = (
  app: FastifyInstance,
  deps: CommsSectionDeps,
): void => {
  const change = async (
    request: Parameters<CommsSectionDeps['requireActorContext']>[0],
    reply: Parameters<typeof sendApiError>[0],
    reverse: boolean,
  ) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(InputSchema, request.body, reply)
    if (!params || !input) return reply
    const message = await deps.prisma.commsMessage.findUnique({
      where: { id: params.id },
      select: {
        id: true,
        conversationId: true,
        kind: true,
        importedAt: true,
        repliedAt: true,
        noReplyNeededAt: true,
      },
    })
    if (!message) return sendApiError(reply, 404, 'NOT_FOUND', 'Message not found')
    const access = await loadCommsConversationAccess(
      deps.prisma, actor, message.conversationId,
    )
    if (!access?.permissions.canUpdateState) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Message not found')
    }
    if (message.kind !== 'inbound' || message.importedAt || message.repliedAt
      || (reverse ? !message.noReplyNeededAt : Boolean(message.noReplyNeededAt))) {
      return sendApiError(reply, 409, 'DISPOSITION_UNAVAILABLE', 'This message cannot be changed')
    }
    const changed = await deps.prisma.$transaction(async (tx) => {
      const claim = await tx.commsConversation.updateMany({
        where: {
          id: message.conversationId,
          organizationId: actor.tenant.organizationId,
          revision: input.expectedRevision,
        },
        data: {
          revision: { increment: 1 },
          sendFenceRevision: { increment: 1 },
        },
      })
      if (claim.count !== 1) return false
      await tx.commsMessage.update({
        where: { id: message.id },
        data: { noReplyNeededAt: reverse ? null : new Date() },
      })
      await tx.commsActivity.create({
        data: {
          organizationId: actor.tenant.organizationId,
          conversationId: message.conversationId,
          messageId: message.id,
          actorUserId: actor.actor.actorId,
          kind: reverse ? 'reply_required' : 'no_reply_needed',
          detail: {
            from: reverse ? 'no_reply_needed' : 'needs_reply',
            to: reverse ? 'needs_reply' : 'no_reply_needed',
          },
        },
      })
      const oldest = await tx.commsMessage.findFirst({
        where: {
          conversationId: message.conversationId,
          kind: 'inbound',
          importedAt: null,
          repliedAt: null,
          noReplyNeededAt: null,
        },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
        select: { occurredAt: true },
      })
      await tx.commsConversation.update({
        where: { id: message.conversationId },
        data: {
          oldestNeedsReplyAt: oldest?.occurredAt ?? null,
          state: oldest ? 'needs_reply' : 'resolved',
          resolutionOutcome: oldest ? null : 'no_action_required',
        },
      })
      return true
    })
    if (!changed) {
      return sendApiError(reply, 409, 'CONVERSATION_CHANGED', 'The conversation changed; reload it')
    }
    return createApiResponse({ revision: input.expectedRevision + 1 })
  }

  app.post('/messages/:id/no-reply-needed', (request, reply) =>
    change(request, reply, false))
  app.delete('/messages/:id/no-reply-needed', (request, reply) =>
    change(request, reply, true))
}
