import type { Prisma } from '@prisma/client'

/** Reconcile one original source without overriding a newer explicit disposition. */
export const settleCommsReplySource = async (tx: Prisma.TransactionClient, input: {
  conversationId: string; streamId: string; clientRequestId: string; sent: boolean; expectedFence?: number
}) => {
  const [oldest, newest, conversation, stream] = await Promise.all([
    tx.commsMessage.findFirst({ where: { conversationId: input.conversationId, kind: 'inbound', importedAt: null,
      repliedAt: null, noReplyNeededAt: null }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    select: { occurredAt: true } }),
    tx.commsMessage.findFirst({ where: { conversationId: input.conversationId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { occurredAt: true } }),
    tx.commsConversation.findUniqueOrThrow({ where: { id: input.conversationId },
      select: { state: true, sendFenceRevision: true } }),
    tx.commsStream.findUniqueOrThrow({ where: { id: input.streamId },
      select: { sendClaimId: true, sendClaimFenceRevision: true } }),
  ])
  const fenceUnchanged = stream.sendClaimId === input.clientRequestId
    && (input.expectedFence ?? stream.sendClaimFenceRevision) === conversation.sendFenceRevision
  const newerExplicitState = !fenceUnchanged
    && (conversation.state === 'resolved' || conversation.state === 'snoozed' || conversation.state === 'closed_inactivity')
  const nextState = conversation.state === 'needs_routing' || newerExplicitState ? null : oldest ? 'needs_reply'
    : input.sent && (fenceUnchanged || conversation.state === 'needs_reply' || conversation.state === 'waiting_on_customer')
      ? 'waiting_on_customer' : null
  await tx.commsConversation.update({ where: { id: input.conversationId }, data: {
    revision: { increment: 1 }, oldestNeedsReplyAt: oldest?.occurredAt ?? null,
    latestMessageAt: newest?.occurredAt ?? null,
    ...(nextState ? { state: nextState, resolutionOutcome: null } : {}),
  } })
}
