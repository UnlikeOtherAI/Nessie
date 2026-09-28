import type { PrismaClient } from '@prisma/client'
import { CommsReplyInputSchema } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  ConnectedMailError,
  sendConnectedMailboxMail,
} from '@nessie/team-admin'
import type { ConnectedMailDeps } from '@nessie/team-admin'
import { z } from 'zod'

import {
  eligibleCommsAssignees,
  loadCommsConversationAccess,
} from './access.js'

type ReplyInput = z.infer<typeof CommsReplyInputSchema>
type ReplyDeps = {
  prisma: PrismaClient
  encryptionSecret: ConnectedMailDeps['encryptionSecret']
  threadTokenSecret: string
}

export class CommsReplyFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export const sendHumanCommsReply = async (
  deps: ReplyDeps,
  actor: AuthorizedActionContext,
  conversationId: string,
  input: ReplyInput,
) => {
  const { prisma } = deps

    const previous = await prisma.commsMessage.findUnique({
      where: { clientRequestId: input.idempotencyKey },
    })
    if (previous) {
      if (previous.conversationId !== conversationId || previous.streamId !== input.streamId
        || previous.body !== input.body) {
        throw new CommsReplyFailure(409, 'SEND_KEY_REUSED', 'This send request changed')
      }
      const access = await loadCommsConversationAccess(prisma, actor, conversationId)
      if (!access) throw new CommsReplyFailure(404, 'NOT_FOUND', 'Conversation not found')
      return {
        messageId: previous.id,
        deliveryState: previous.deliveryState,
      }
    }

    const access = await loadCommsConversationAccess(prisma, actor, conversationId)
    if (!access?.permissions.canReply) {
      throw new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'This endpoint cannot send a reply')
    }
    const link = access.conversation.streams.find((item) => item.streamId === input.streamId)
    const endpoint = link?.stream.endpoint
    if (!link || !endpoint || endpoint.provider !== 'email'
      || endpoint.status !== 'active'
      || endpoint.mailboxConnection?.status !== 'active'
      || !endpoint.mailboxConnectionId || endpoint.grants.length === 0) {
      throw new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'This stream has no email sender')
    }
    const replyingTo = await prisma.commsMessage.findFirst({
      where: {
        id: input.inReplyToMessageId,
        conversationId: conversationId,
        streamId: input.streamId,
        kind: 'inbound',
      },
    })
    if (!replyingTo) {
      throw new CommsReplyFailure(409, 'REPLY_CONTEXT_CHANGED', 'Choose a current customer message')
    }
    if (!replyingTo.rfcMessageId) {
      throw new CommsReplyFailure(409, 'EMAIL_THREADING_UNAVAILABLE', 'The source message has no reply reference')
    }
    const latestInbound = await prisma.commsMessage.findFirst({
      where: { conversationId: conversationId, streamId: input.streamId, kind: 'inbound' },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    })
    if (latestInbound?.id !== replyingTo.id) {
      throw new CommsReplyFailure(409, 'REPLY_CONTEXT_CHANGED', 'Reply to the latest customer message')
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
          id: conversationId,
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
          conversationId: conversationId,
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
      throw new CommsReplyFailure(409, 'CONVERSATION_CHANGED', 'A new message or send changed this conversation')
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
          encryptionSecret: deps.encryptionSecret,
          threadTokenSecret: deps.threadTokenSecret,
        },
        {
          conversationId: conversationId,
          streamId: input.streamId,
          sendFenceRevision: input.expectedSendFenceRevision,
          authorizeCurrentActor: async () => {
            const current = await loadCommsConversationAccess(prisma, actor, conversationId)
            if (!current?.permissions.canReply) return false
            const members = await eligibleCommsAssignees(
              prisma, actor, [endpoint.teamId],
            )
            return members.some((user) => user.id === actor.actor.actorId)
          },
        },
      )
    } catch (error) {
      const action = error instanceof ConnectedMailError && error.actionId
        ? await prisma.mailboxSendAction.findUnique({
          where: { id: error.actionId },
          select: { id: true, messageId: true, state: true },
        })
        : await prisma.mailboxSendAction.findUnique({
          where: { connectionId_clientRequestId: {
            connectionId: endpoint.mailboxConnectionId,
            clientRequestId: input.idempotencyKey,
          } },
          select: { id: true, messageId: true, state: true },
        })
      const uncertain = action?.state === 'delivery_unknown'
        || action?.state === 'dispatching'
        || (error instanceof ConnectedMailError && error.code === 'DELIVERY_UNKNOWN')
      await prisma.$transaction(async (tx) => {
        await tx.commsMessage.update({
          where: { clientRequestId: input.idempotencyKey },
          data: {
            deliveryState: uncertain ? 'delivery_unknown' : 'failed',
            sendActionId: action?.id ?? null,
            rfcMessageId: action?.messageId ?? null,
          },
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
      const code = error instanceof ConnectedMailError ? error.code
        : uncertain ? 'DELIVERY_UNKNOWN' : 'PROVIDER_FAILED'
      throw new CommsReplyFailure(
        uncertain ? 409 : 422, code,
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
            conversationId: conversationId,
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
            conversationId: conversationId,
            kind: 'inbound',
            repliedAt: null,
            noReplyNeededAt: null,
            importedAt: null,
          },
          orderBy: { occurredAt: 'asc' },
          select: { occurredAt: true },
        })
        await tx.commsConversation.update({
          where: { id: conversationId },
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
    return { messageId: message.id, deliveryState: message.deliveryState }
}
