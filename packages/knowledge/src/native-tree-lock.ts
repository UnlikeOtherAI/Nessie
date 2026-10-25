import { Prisma } from '@prisma/client'

/** Serialize exact-name retries before they hold any page/space rows. */
export const lockKnowledgeFolderName = async (
  tx: Prisma.TransactionClient, spaceId: string, parentPageId: string | undefined, title: string,
): Promise<void> => {
  const key = JSON.stringify(['knowledge_folder_name', spaceId, parentPageId ?? null, title])
  // PostgreSQL keeps single-bigint and two-integer advisory namespaces separate.
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
}

export const lockKnowledgeTreeMoves = async (tx: Prisma.TransactionClient, spaceId: string): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtext(${spaceId}), hashtext('knowledge_tree_move'))
  `)
}

/** A caller holding a page row cannot wait behind a tree-first transfer. */
export const tryLockKnowledgeTreeMoves = async (tx: Prisma.TransactionClient, spaceId: string): Promise<boolean> => {
  const [row] = await tx.$queryRaw<Array<{ locked: boolean }>>(Prisma.sql`
    SELECT pg_try_advisory_xact_lock(hashtext(${spaceId}), hashtext('knowledge_tree_move')) AS locked
  `)
  return row?.locked === true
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
