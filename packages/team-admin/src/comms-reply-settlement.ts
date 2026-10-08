import type { Prisma } from '@prisma/client'

type Resolution = 'sent' | 'dispatching' | 'delivery_unknown' | 'failed'

/**
 * Settle only the inbound rows captured by this reply's durable claim. An
 * arrival imported after the claim has no matching replyClaimId, even when its
 * provider timestamp ties or precedes the replied-to message's timestamp.
 */
export const settleCommsReply = async (
  tx: Prisma.TransactionClient,
  input: {
    clientRequestId: string
    deliveryState: Resolution
    sendActionId?: string | null
    rfcMessageId?: string | null
    providerMessageId?: string | null
    /** Why a Meta send failed (a `MetaErrorCode`); written with `failed` only. */
    deliveryErrorCode?: string | null
    /** A correlated provider receipt can report final failure after transport accepted a send. */
    confirmedDeliveryFailure?: boolean
  },
): Promise<void> => {
  const outbound = await tx.commsMessage.findUnique({
    where: { clientRequestId: input.clientRequestId },
    select: {
      id: true, conversationId: true, streamId: true,
      deliveryState: true,
      stream: { select: { endpointId: true } },
    },
  })
  if (!outbound?.streamId || !outbound.stream) return
  // Intake, dispatch admission and recovery all acquire endpoint then stream.
  // Recheck after locking: a concurrent settlement may already be terminal.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${outbound.stream.endpointId}))`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${outbound.streamId}))`
  // UI disposition/state mutations lock this row before changing a message.
  // Read their final state only after taking the same row lock, and keep that
  // order before touching inbound rows to avoid an inverse-lock deadlock.
  await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${outbound.conversationId}::uuid FOR UPDATE`
  const current = await tx.commsMessage.findUniqueOrThrow({
    where: { id: outbound.id }, select: { deliveryState: true },
  })
  const metadata = {
    ...(input.sendActionId === undefined ? {} : { sendActionId: input.sendActionId }),
    ...(input.rfcMessageId === undefined ? {} : { rfcMessageId: input.rfcMessageId }),
    ...(input.providerMessageId === undefined
      ? {} : { providerMessageId: input.providerMessageId }),
  }
  if (current.deliveryState === 'sent') {
    if (input.deliveryState === 'failed' && input.confirmedDeliveryFailure) {
      await tx.commsMessage.update({ where: { id: outbound.id }, data: {
        deliveryState: 'failed', ...metadata, deliveryErrorCode: input.deliveryErrorCode,
      } })
      await tx.commsMessage.updateMany({ where: { replySettlementId: input.clientRequestId,
        noReplyNeededAt: null, importedAt: null }, data: { repliedAt: null, replySettlementId: null } })
      const oldest = await tx.commsMessage.findFirst({ where: { conversationId: outbound.conversationId,
        kind: 'inbound', repliedAt: null, noReplyNeededAt: null, importedAt: null },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], select: { occurredAt: true } })
      // Preserve newer explicit resolve/snooze/close decisions; failure remains visible on the send.
      await tx.commsConversation.updateMany({ where: { id: outbound.conversationId,
        state: { in: ['waiting_on_customer', 'needs_reply'] } }, data: {
        revision: { increment: 1 }, oldestNeedsReplyAt: oldest?.occurredAt ?? null,
        ...(oldest ? { state: 'needs_reply' } : {}),
      } })
      return
    }
    if (input.deliveryState === 'sent' && Object.keys(metadata).length > 0) {
      await tx.commsMessage.update({
        where: { id: outbound.id },
        data: metadata,
      })
    }
    return
  }
  if (current.deliveryState === 'failed' && input.deliveryState !== 'sent') return

  await tx.commsMessage.update({
    where: { id: outbound.id },
    data: {
      deliveryState: input.deliveryState,
      ...metadata,
      ...(input.deliveryState === 'failed' && input.deliveryErrorCode !== undefined
        ? { deliveryErrorCode: input.deliveryErrorCode } : {}),
    },
  })
  if (input.deliveryState === 'dispatching' || input.deliveryState === 'delivery_unknown') return

  if (input.deliveryState === 'sent') {
    await tx.commsMessage.updateMany({
      where: {
        conversationId: outbound.conversationId,
        streamId: outbound.streamId,
        kind: 'inbound',
        replyClaimId: input.clientRequestId,
        repliedAt: null,
        noReplyNeededAt: null,
      },
      data: { repliedAt: new Date(), replySettlementId: input.clientRequestId },
    })
  }
  await tx.commsMessage.updateMany({
    where: { replyClaimId: input.clientRequestId },
    data: { replyClaimId: null },
  })
  const [oldest, newest, conversation, stream] = await Promise.all([
    tx.commsMessage.findFirst({
      where: {
        conversationId: outbound.conversationId,
        kind: 'inbound', importedAt: null,
        repliedAt: null, noReplyNeededAt: null,
      },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      select: { occurredAt: true },
    }),
    tx.commsMessage.findFirst({
      where: { conversationId: outbound.conversationId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { occurredAt: true },
    }),
    tx.commsConversation.findUniqueOrThrow({
      where: { id: outbound.conversationId },
      select: { state: true, sendFenceRevision: true },
    }),
    tx.commsStream.findUniqueOrThrow({
      where: { id: outbound.streamId },
      select: { sendClaimId: true, sendClaimFenceRevision: true },
    }),
  ])
  const fenceUnchanged = stream.sendClaimId === input.clientRequestId
    && stream.sendClaimFenceRevision === conversation.sendFenceRevision
  const newerExplicitState = !fenceUnchanged
    && (conversation.state === 'resolved' || conversation.state === 'snoozed'
      || conversation.state === 'closed_inactivity')
  const nextState = conversation.state === 'needs_routing' || newerExplicitState
    ? null : oldest ? 'needs_reply'
      : input.deliveryState === 'sent'
        && (fenceUnchanged || conversation.state === 'needs_reply'
          || conversation.state === 'waiting_on_customer')
        ? 'waiting_on_customer' : null
  await tx.commsStream.updateMany({
    where: { id: outbound.streamId, sendClaimId: input.clientRequestId },
    data: { sendClaimId: null, sendClaimedAt: null, sendClaimFenceRevision: null },
  })
  await tx.commsConversation.update({
    where: { id: outbound.conversationId },
    data: {
      revision: { increment: 1 },
      oldestNeedsReplyAt: oldest?.occurredAt ?? null,
      latestMessageAt: newest?.occurredAt ?? null,
      ...(nextState ? { state: nextState, resolutionOutcome: null } : {}),
    },
  })
}
