import type { Prisma, PrismaClient } from '@prisma/client'
import {
  parseThreadId,
  UoaSessionIdentitySchema,
  type AuthorizedActionContext,
  type CommsReplyInputSchema,
} from '@nessie/schemas'
import type { z } from 'zod'
import {
  CommsNessieSupportReplyError,
  enqueueNessieSupportCrmCapture,
  sendCommsNessieSupportReply,
  type CommsNessieSupportReplyErrorCode,
  type NessieSupportDelivery,
} from '@nessie/team-admin'

import { toInputJson } from '../../db/prisma-json.js'
import type { RouteDeps } from '../../routes/types.js'
import { emitAuditEvent } from '../audit.js'
import { publishMessageNew } from '../message-delivery.js'

/*
 * A support person's answer on the Nessie Support channel
 * (docs/standards/nessie-support.md): it lands in the reporter's own Nessie
 * Support direct message, in their team, as "Nessie Support". The first
 * person to answer a reporter is who the reporter is written to our CRM as,
 * so this is also where that capture is queued.
 */

export type NessieSupportRealtime = Pick<RouteDeps, 'realtimeHub' | 'buildChannelRealtimeScopes'>
type CommsReplyInput = z.infer<typeof CommsReplyInputSchema>

const REFUSALS: Readonly<Record<CommsNessieSupportReplyErrorCode, { status: number; message: string }>> = {
  SEND_KEY_REUSED: { status: 409, message: 'This send request changed' },
  REPLY_UNAVAILABLE: { status: 409, message: 'This channel cannot send this reply now' },
  MESSAGE_TOO_LONG: { status: 422, message: "The reply is longer than this channel's limit" },
  CONVERSATION_CHANGED: { status: 409, message: 'A new message or send changed this conversation' },
  REPLY_LIMIT_REACHED: { status: 409, message: 'This conversation has reached its reply limit' },
  REPORTER_UNAVAILABLE: { status: 409, message: 'This person can no longer be reached in Nessie' },
}

export class NessieSupportReplyRefused extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

/**
 * The replier becomes who the reporter is written to the CRM as, when nobody
 * is yet: their own session's UnlikeOtherAI identity, never a program's.
 */
const adoptCrmIdentity = async (
  tx: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  delivery: NessieSupportDelivery,
): Promise<void> => {
  if (!delivery.crmIdentityMissing || actor.actor.actorType !== 'user'
    || actor.actionContext.agentCredentialId || actor.actionContext.agentId) return
  const identity = UoaSessionIdentitySchema.safeParse(actor.actionContext.uoaIdentity)
  const link = await tx.commsNessieSupportLink.update({
    where: { id: delivery.linkId },
    data: {
      crmIdentityUserId: actor.actor.actorId,
      ...(identity.success ? { crmIdentityUoaIdentity: toInputJson(identity.data) } : {}),
    },
    select: { id: true, crmCapturedAt: true, crmIdentityUserId: true },
  })
  await enqueueNessieSupportCrmCapture(tx, link, delivery.messageId)
}

/** The reporter's new message and every report card it answers, told to whoever has them open. */
const announce = async (
  prisma: PrismaClient,
  realtime: NessieSupportRealtime,
  delivery: NessieSupportDelivery,
  body: string,
): Promise<void> => {
  const message = await prisma.message.findUnique({
    where: { id: delivery.messageId },
    select: { id: true, content: true, role: true, userId: true, agentId: true },
  })
  if (message) {
    await publishMessageNew(realtime, {
      channel: {
        id: delivery.channelId, organizationId: delivery.organizationId,
        systemChannelType: 'nessie_support', visibility: 'private',
      },
      message: { ...message, content: body },
      threadId: delivery.threadId,
    })
  }
  if (delivery.answeredCardIds.length === 0) return
  const cards = await prisma.agentCard.findMany({
    where: { id: { in: delivery.answeredCardIds } },
    select: {
      id: true, messageId: true, threadId: true, channelId: true, organizationId: true,
      channel: { select: { systemChannelType: true, visibility: true } },
    },
  })
  for (const card of cards) {
    realtime.realtimeHub.publishWs(realtime.buildChannelRealtimeScopes({
      channelId: card.channelId, organizationId: card.organizationId,
      systemChannelType: card.channel.systemChannelType, visibility: card.channel.visibility,
    }), { event: 'card.updated', data: { cardId: card.id, messageId: card.messageId,
      status: 'resolved', threadId: parseThreadId(card.threadId) } })
  }
}

export const sendNessieSupportReply = async (
  deps: { prisma: PrismaClient; realtime?: NessieSupportRealtime },
  actor: AuthorizedActionContext,
  target: { conversationId: string; input: CommsReplyInput; authorize: () => Promise<boolean> },
) => {
  const { prisma } = deps
  const { conversationId, input } = target
  try {
    const result = await sendCommsNessieSupportReply(prisma, {
      organizationId: actor.tenant.organizationId,
      conversationId,
      streamId: input.streamId,
      idempotencyKey: input.idempotencyKey,
      body: input.body,
      expectedRevision: input.expectedRevision,
      expectedSendFenceRevision: input.expectedSendFenceRevision,
      inReplyToMessageId: input.inReplyToMessageId,
      author: { kind: 'person', userId: actor.actor.actorId },
      authorize: target.authorize,
      onDelivered: async (tx, delivery) => {
        await adoptCrmIdentity(tx, actor, delivery)
        await emitAuditEvent(tx, {
          action: 'nessie_support.reply_sent', actorContext: actor, outcome: 'success',
          resourceType: 'message', resourceId: delivery.messageId, metadata: { conversationId },
        })
      },
    })
    if (result.delivery && deps.realtime) {
      // Best effort: the reply is already in the reporter's direct message; a lost announcement costs a refresh.
      await announce(prisma, deps.realtime, result.delivery, input.body).catch(() => undefined)
    }
    return { messageId: result.messageId, deliveryState: result.deliveryState }
  } catch (error) {
    if (error instanceof CommsNessieSupportReplyError) {
      const refusal = REFUSALS[error.code]
      throw new NessieSupportReplyRefused(refusal.status, error.code, refusal.message)
    }
    throw error
  }
}
