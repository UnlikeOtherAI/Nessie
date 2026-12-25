import type { PrismaClient } from '@prisma/client'
import { LIVE_DRAFT_SILENCE_MS } from '@nessie/schemas'

/** Kept well past the moment readers stop seeing it, so a slow writer never loses the row it updates. */
const ABANDONED_AFTER_MS = 10 * LIVE_DRAFT_SILENCE_MS

/** A design call deletes its own draft. This takes the ones whose worker died first. */
export const deleteAbandonedPageDrafts = async (
  prisma: Pick<PrismaClient, 'knowledgePageLiveDraft'>, now = new Date(),
): Promise<number> => {
  const { count } = await prisma.knowledgePageLiveDraft.deleteMany({
    where: { updatedAt: { lt: new Date(now.getTime() - ABANDONED_AFTER_MS) } },
  })
  return count
}
