import { Prisma } from '@prisma/client'

export const lockKnowledgeTreeMoves = async (tx: Prisma.TransactionClient, spaceId: string): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtext(${spaceId}), hashtext('knowledge_tree_move'))
  `)
}

export const nextKnowledgeSiblingPosition = async (
  tx: Prisma.TransactionClient, spaceId: string, parentPageId?: string | null, excludingPageId?: string,
): Promise<number> => {
  const siblings = await tx.knowledgePage.aggregate({
    where: { spaceId, parentPageId: parentPageId ?? null, deletedAt: null,
      ...(excludingPageId ? { id: { not: excludingPageId } } : {}) },
    _max: { position: true },
  })
  return (siblings._max.position ?? -1) + 1
}
