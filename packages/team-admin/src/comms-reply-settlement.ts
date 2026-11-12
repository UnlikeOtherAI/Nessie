import type { Prisma } from '@prisma/client'
import { ClientsEmailReplyCoverageSchema } from '@nessie/schemas'
import { settleCommsReplySource } from './comms-reply-source-settlement.js'
import { queueCommsCrmSuggestionReview } from './comms-crm-suggestion-queue.js'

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
      id: true, conversationId: true, streamId: true, replyCoverage: true,
      deliveryState: true,
      stream: { select: { endpointId: true, endpoint: { select: { ownerUserId: true } } } },
    },
  })
  if (!outbound?.streamId || !outbound.stream) return
  // An owner-only channel's messages (iMessage on a Mac) never go to CRM suggestion review.
  const reviewForCrm = !outbound.stream.endpoint?.ownerUserId
  // Intake, dispatch admission and recovery all acquire endpoint then stream.
  // Recheck after locking: a concurrent settlement may already be terminal.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${outbound.stream.endpointId}))`
  const parsed = ClientsEmailReplyCoverageSchema.safeParse(outbound.replyCoverage)
  if (outbound.replyCoverage != null && !parsed.success) throw new Error('INVALID_REPLY_COVERAGE')
  const sources = parsed.success ? parsed.data.sources
    : [{ c: outbound.conversationId, s: outbound.streamId, f: undefined }]
  for (const id of [...new Set(sources.map((source) => source.s))].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`
  }
  // UI disposition/state mutations lock this row before changing a message.
  // Read their final state only after taking the same row lock, and keep that
  // order before touching inbound rows to avoid an inverse-lock deadlock.
  for (const id of [...new Set(sources.map((source) => source.c))].sort()) {
    await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${id}::uuid FOR UPDATE`
  }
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
      for (const id of [...new Set(sources.map((source) => source.c))]) {
        const oldest = await tx.commsMessage.findFirst({ where: { conversationId: id,
          kind: 'inbound', repliedAt: null, noReplyNeededAt: null, importedAt: null },
        orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], select: { occurredAt: true } })
        await tx.commsConversation.updateMany({ where: { id,
          state: { in: ['waiting_on_customer', 'needs_reply'] } }, data: {
          revision: { increment: 1 }, oldestNeedsReplyAt: oldest?.occurredAt ?? null,
          ...(oldest ? { state: 'needs_reply' } : {}),
        } })
      }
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
    if (reviewForCrm) await queueCommsCrmSuggestionReview(tx, outbound.id)
    await tx.commsMessage.updateMany({
      where: {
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
  for (const source of [...new Map(sources.map((source) => [source.c, source])).values()]) {
    await settleCommsReplySource(tx, { conversationId: source.c, streamId: source.s,
      clientRequestId: input.clientRequestId, sent: input.deliveryState === 'sent',
      ...(source.f === undefined ? {} : { expectedFence: source.f }) })
  }
  await tx.commsStream.updateMany({ where: { sendClaimId: input.clientRequestId },
    data: { sendClaimId: null, sendClaimedAt: null, sendClaimFenceRevision: null } })
}
