import type { FastifyInstance } from 'fastify'
import { CommsReplyInputSchema } from '@nessie/schemas'
import {
  ConnectedMailError,
  sendConnectedMailboxMail,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { loadCommsConversationAccess } from '../services/comms/access.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()

export const registerCustomerCommsReplyRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/api/comms/conversations/:id/replies', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(CommsReplyInputSchema, request.body, reply)
    if (!params || !input) return reply

    const previous = await prisma.commsMessage.findUnique({
      where: { clientRequestId: input.idempotencyKey },
    })
    if (previous) {
      if (previous.conversationId !== params.id || previous.streamId !== input.streamId
        || previous.body !== input.body) {
        return sendApiError(reply, 409, 'SEND_KEY_REUSED', 'This send request changed')
      }
      const access = await loadCommsConversationAccess(prisma, actor, params.id)
      if (!access) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
      return createApiResponse({
        messageId: previous.id,
        deliveryState: previous.deliveryState,
      })
    }

    const access = await loadCommsConversationAccess(prisma, actor, params.id)
    if (!access?.permissions.canReply) {
      return sendApiError(reply, 409, 'REPLY_UNAVAILABLE', 'This endpoint cannot send a reply')
    }
    const link = access.conversation.streams.find((item) => item.streamId === input.streamId)
    const endpoint = link?.stream.endpoint
    if (!link || !endpoint || endpoint.provider !== 'email'
      || endpoint.status !== 'active'
      || endpoint.mailboxConnection?.status !== 'active'
      || !endpoint.mailboxConnectionId || endpoint.grants.length === 0) {
      return sendApiError(reply, 409, 'REPLY_UNAVAILABLE', 'This stream has no email sender')
    }
    const replyingTo = await prisma.commsMessage.findFirst({
      where: {
        id: input.inReplyToMessageId,
        conversationId: params.id,
        streamId: input.streamId,
        kind: 'inbound',
      },
    })
    if (!replyingTo) {
      return sendApiError(reply, 409, 'REPLY_CONTEXT_CHANGED', 'Choose a current customer message')
    }
    if (!replyingTo.rfcMessageId) {
      return sendApiError(reply, 409, 'EMAIL_THREADING_UNAVAILABLE', 'The source message has no reply reference')
    }
    const latestInbound = await prisma.commsMessage.findFirst({
      where: { conversationId: params.id, streamId: input.streamId, kind: 'inbound' },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    })
    if (latestInbound?.id !== replyingTo.id) {
      return sendApiError(reply, 409, 'REPLY_CONTEXT_CHANGED', 'Reply to the latest customer message')
    }
    const claimed = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.streamId}))`
      const stream = await tx.commsStream.findUnique({
        where: { id: input.streamId },
        select: { sendClaimId: true },
      })
      if (!stream || stream.sendClaimId) return false
      const updated = await tx.commsConversation.updateMany({
        where: {
          id: params.id,
          organizationId: actor.tenant.organizationId,
          revision: input.expectedRevision,
          sendFenceRevision: input.expectedSendFenceRevision,
        },
        data: { revision: { increment: 1 } },
      })
      if (updated.count !== 1) return false
      await tx.commsStream.update({
        where: { id: input.streamId },
        data: {
          sendClaimId: input.idempotencyKey,
          sendClaimedAt: new Date(),
          sendClaimFenceRevision: input.expectedSendFenceRevision,
        },
      })
      await tx.commsMessage.create({
        data: {
          conversationId: params.id,
          streamId: input.streamId,
          clientRequestId: input.idempotencyKey,
          replyToMessageId: input.inReplyToMessageId,
          kind: 'outbound',
          body: input.body,
          authorUserId: actor.actor.actorId,
          occurredAt: new Date(),
          deliveryState: 'pending',
        },
      })
      return true
    })
    if (!claimed) {
      return sendApiError(reply, 409, 'CONVERSATION_CHANGED', 'A new message or send changed this conversation')
    }

    let result
    try {
      result = await sendConnectedMailboxMail(
        prisma,
        { organizationId: actor.tenant.organizationId, userId: actor.actor.actorId },
        endpoint.mailboxConnectionId,
        {
          idempotencyKey: input.idempotencyKey,
          to: [link.stream.customerAddress],
          subject: link.stream.subject || access.conversation.topic,
          body: input.body,
          ...(replyingTo.rfcMessageId ? { inReplyTo: replyingTo.rfcMessageId } : {}),
        },
        {
          encryptionSecret: deps.encryptionKeyRing,
          threadTokenSecret: deps.authSecret,
        },
        {
          conversationId: params.id,
          streamId: input.streamId,
          sendFenceRevision: input.expectedSendFenceRevision,
        },
      )
    } catch (error) {
      const uncertain = !(error instanceof ConnectedMailError)
        || error.code === 'DELIVERY_UNKNOWN'
      await prisma.$transaction(async (tx) => {
        await tx.commsMessage.update({
          where: { clientRequestId: input.idempotencyKey },
          data: { deliveryState: uncertain ? 'delivery_unknown' : 'failed' },
        })
        if (!uncertain) {
          await tx.commsStream.updateMany({
            where: { id: input.streamId, sendClaimId: input.idempotencyKey },
            data: {
              sendClaimId: null,
              sendClaimedAt: null,
              sendClaimFenceRevision: null,
            },
          })
        }
      })
      const code = error instanceof ConnectedMailError ? error.code : 'DELIVERY_UNKNOWN'
      return sendApiError(
        reply, uncertain ? 409 : 422, code,
        uncertain ? 'Delivery is uncertain; check the message before sending again'
          : 'The reply could not be sent',
      )
    }

    await prisma.$transaction(async (tx) => {
      await tx.commsMessage.update({
        where: { clientRequestId: input.idempotencyKey },
        data: {
          sendActionId: result.actionId,
          providerMessageId: result.messageId,
          rfcMessageId: result.messageId,
          deliveryState: result.status === 'sent' ? 'sent' : 'dispatching',
        },
      })
      if (result.status === 'sent') {
        await tx.commsMessage.updateMany({
          where: {
            conversationId: params.id,
            streamId: input.streamId,
            kind: 'inbound',
            occurredAt: { lte: replyingTo.occurredAt },
            repliedAt: null,
            noReplyNeededAt: null,
          },
          data: { repliedAt: new Date() },
        })
        const oldest = await tx.commsMessage.findFirst({
          where: {
            conversationId: params.id,
            kind: 'inbound',
            repliedAt: null,
            noReplyNeededAt: null,
            importedAt: null,
          },
          orderBy: { occurredAt: 'asc' },
          select: { occurredAt: true },
        })
        await tx.commsConversation.update({
          where: { id: params.id },
          data: {
            oldestNeedsReplyAt: oldest?.occurredAt ?? null,
            state: oldest ? 'needs_reply' : 'waiting_on_customer',
            latestMessageAt: new Date(),
          },
        })
        await tx.commsStream.updateMany({
          where: { id: input.streamId, sendClaimId: input.idempotencyKey },
          data: { sendClaimId: null, sendClaimedAt: null, sendClaimFenceRevision: null },
        })
      }
    })
    const message = await prisma.commsMessage.findUniqueOrThrow({
      where: { clientRequestId: input.idempotencyKey },
      select: { id: true, deliveryState: true },
    })
    return createApiResponse({ messageId: message.id, deliveryState: message.deliveryState })
  })
}
