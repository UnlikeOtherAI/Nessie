import type { Prisma } from '@prisma/client'

/** Server-owned job identity, never accepted from a Clients send request. */
export type CommsSendOrigin =
  | { kind: 'outbox'; itemId: string }
  | { kind: 'outreach'; batchId: string; recipientId: string; authorityEpochId: string }

/**
 * Lock the origin before reserving its CommsMessage. Recovery takes these same
 * row locks before reading that message, in a later statement. Either recovery
 * retires the key first, or it sees the committed reservation and cannot resend.
 * This is a claim fence; the channel's live human admission still applies.
 */
export const lockCommsSendOrigin = async (tx: Prisma.TransactionClient, input: {
  sendOrigin?: CommsSendOrigin; idempotencyKey: string; endpointId: string; organizationId: string;
}): Promise<boolean> => {
  const origin = input.sendOrigin
  if (!origin) return true
  if (origin.kind === 'outbox') {
    await tx.$queryRaw`SELECT id FROM outbox_items WHERE id = ${origin.itemId}::uuid FOR UPDATE`
    return await tx.outboxItem.findFirst({ where: { id: origin.itemId, status: 'sending',
      sendKey: input.idempotencyKey, endpointId: input.endpointId, organizationId: input.organizationId },
    select: { id: true } }) !== null
  }
  // Batch precedes recipient everywhere, including pause/cancel and stale recovery.
  await tx.$queryRaw`SELECT id FROM outreach_batches WHERE id = ${origin.batchId}::uuid FOR UPDATE`
  await tx.$queryRaw`SELECT id FROM outreach_recipients WHERE id = ${origin.recipientId}::uuid FOR UPDATE`
  return await tx.outreachRecipient.findFirst({ where: { id: origin.recipientId,
    batchId: origin.batchId, state: 'sending', sendKey: input.idempotencyKey,
    batch: { currentAuthorityId: origin.authorityEpochId, endpointId: input.endpointId,
      organizationId: input.organizationId } }, select: { id: true } }) !== null
}
