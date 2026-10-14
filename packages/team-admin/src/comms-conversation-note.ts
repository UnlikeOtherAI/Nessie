import type { Prisma } from '@prisma/client'

/** A Clients note and its receipt fence advance commit together. Authority belongs to the caller. */
export const appendCommsConversationNote = async (
  tx: Prisma.TransactionClient,
  input: { conversationId: string; body: string; authorUserId: string; now?: Date },
) => {
  const note = await tx.commsMessage.create({ data: { conversationId: input.conversationId,
    kind: 'note', body: input.body, authorUserId: input.authorUserId, occurredAt: input.now ?? new Date() } })
  await tx.commsConversation.update({ where: { id: input.conversationId },
    data: { revision: { increment: 1 }, sendFenceRevision: { increment: 1 } } })
  return note
}
