import type { Prisma } from '@prisma/client'
import type { ApprovalGateMetadata } from '@nessie/schemas'

/**
 * Stamp every copy of an approval's card with what was decided.
 *
 * Every copy, not the one in a given thread: the same approval can be waiting
 * in a room and in two owners' assistant conversations, and a card still
 * offering Approve after somebody else answered is a lie about what the button
 * will do.
 */
export const updateApprovalCardsStatus = async (
  tx: Prisma.TransactionClient,
  input: { approvalId: string; status: ApprovalGateMetadata['status'] },
): Promise<number> => {
  const cards = await tx.message.findMany({
    select: { id: true, metadata: true },
    where: { metadata: { equals: input.approvalId, path: ['approvalGate', 'approvalId'] } },
  })
  let updated = 0
  for (const card of cards) {
    if (!card.metadata || Array.isArray(card.metadata)) continue
    const metadata = card.metadata as Record<string, unknown>
    const gate = metadata['approvalGate']
    if (!gate || typeof gate !== 'object' || Array.isArray(gate)) continue
    await tx.message.update({
      data: {
        metadata: {
          ...metadata,
          approvalGate: { ...(gate as Record<string, unknown>), status: input.status },
        } as Prisma.InputJsonValue,
      },
      where: { id: card.id },
    })
    updated += 1
  }
  return updated
}
