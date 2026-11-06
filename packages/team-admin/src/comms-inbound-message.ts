import type { Prisma } from '@prisma/client'
import type { CommsStoredAttachment } from '@nessie/schemas'
import { hasPendingCommsAttachment, queueCommsAttachmentSync } from './comms-attachment-queue.js'

/** Live transport intake shares the same stream, conversation fences and attachment queue. */
export const storeCommsInboundMessage = async (tx: Prisma.TransactionClient, input: {
  endpointId: string; organizationId: string; address: string; identityId: string | null;
  providerMessageId: string; body: string; occurredAt: Date; attachments: CommsStoredAttachment[]
}) => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.endpointId}))`
  const stream = await tx.commsStream.upsert({
    where: { endpointId_externalStreamId: { endpointId: input.endpointId, externalStreamId: input.address } },
    update: {}, create: { endpointId: input.endpointId, externalStreamId: input.address, customerAddress: input.address,
      identityId: input.identityId,
      conversations: { create: { conversation: { create: {
        organizationId: input.organizationId, topic: input.address, state: 'resolved',
      } } } },
    }, include: { conversations: { take: 1 } },
  })
  if (!stream.identityId && input.identityId) {
    await tx.commsStream.updateMany({ where: { id: stream.id, identityId: null },
      data: { identityId: input.identityId } })
  }
  const conversationId = stream.conversations[0]?.conversationId
  if (!conversationId) throw new Error('INBOUND_STREAM_WITHOUT_CONVERSATION')
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${stream.id}))`
  await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
  const created = await tx.commsMessage.createMany({ data: [{ streamId: stream.id, conversationId,
    kind: 'inbound', body: input.body, providerMessageId: input.providerMessageId, occurredAt: input.occurredAt,
    ...(input.attachments.length ? { attachmentSummary: input.attachments } : {}),
  }], skipDuplicates: true })
  const message = await tx.commsMessage.findUniqueOrThrow({
    where: { streamId_providerMessageId: { streamId: stream.id, providerMessageId: input.providerMessageId } },
    select: { id: true },
  })
  if (created.count > 0) {
    const oldest = await tx.commsMessage.findFirst({ where: { conversationId, kind: 'inbound',
      repliedAt: null, noReplyNeededAt: null, importedAt: null }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    select: { occurredAt: true } })
    const newest = await tx.commsMessage.findFirst({ where: { conversationId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { occurredAt: true } })
    await tx.commsConversation.update({ where: { id: conversationId }, data: {
      revision: { increment: 1 }, sendFenceRevision: { increment: 1 }, state: 'needs_reply',
      latestMessageAt: newest?.occurredAt ?? null, oldestNeedsReplyAt: oldest?.occurredAt ?? null,
      resolutionOutcome: null,
    } })
    if (hasPendingCommsAttachment(input.attachments)) {
      await queueCommsAttachmentSync(tx, { messageId: message.id, reason: 'arrival' })
    }
  }
  return { created: created.count > 0, streamId: stream.id, conversationId, messageId: message.id }
}
