import type { Prisma } from '@prisma/client'

/**
 * A Clients note and its receipt fence advance commit together. Authority
 * belongs to the caller. A person's note names them (a shared answer); an
 * agent's names the agent (a customer service's result).
 */
export const appendCommsConversationNote = async (
  tx: Prisma.TransactionClient,
  input: { conversationId: string; body: string; now?: Date; clientRequestId?: string }
    & ({ authorUserId: string; authorAgentId?: never } | { authorAgentId: string; authorUserId?: never }),
) => {
  const note = await tx.commsMessage.create({ data: { conversationId: input.conversationId,
    ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
    kind: 'note', body: input.body, occurredAt: input.now ?? new Date(),
    ...(input.authorUserId ? { authorUserId: input.authorUserId } : { authorAgentId: input.authorAgentId }) } })
  await tx.commsConversation.update({ where: { id: input.conversationId },
    data: { revision: { increment: 1 }, sendFenceRevision: { increment: 1 } } })
  return note
}
