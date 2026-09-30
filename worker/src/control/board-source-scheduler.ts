import type { PrismaClient } from '@prisma/client'
import { BOARD_SOURCE_CLAIM_TIMEOUT_MS } from '@nessie/schemas'

/**
 * Claim the sources that are due. The conditional UPDATE on `claimedAt` is what
 * stops two workers running one source at once; a claim older than the timeout
 * belonged to a worker that died mid-page.
 */
export const sweepDueBoardSources = async (
  prisma: PrismaClient,
  input: { limit: number; now?: Date; sourceId?: string },
): Promise<{ sourceId: string; claimedAt: Date }[]> => {
  const now = input.now ?? new Date()
  const staleClaim = new Date(now.getTime() - BOARD_SOURCE_CLAIM_TIMEOUT_MS)

  const due = await prisma.boardSource.findMany({
    where: {
      healthState: { notIn: ['paused', 'owner_inactive'] },
      ...(input.sourceId ? { id: input.sourceId } : {}),
      nextRunAt: { lte: now },
      OR: [{ claimedAt: null }, { claimedAt: { lt: staleClaim } }],
    },
    orderBy: { nextRunAt: 'asc' },
    take: input.limit,
    select: { id: true, claimedAt: true },
  })

  const claimed: { sourceId: string; claimedAt: Date }[] = []
  for (const source of due) {
    const result = await prisma.boardSource.updateMany({
      where: { id: source.id, claimedAt: source.claimedAt },
      data: { claimedAt: now },
    })
    if (result.count === 1) claimed.push({ sourceId: source.id, claimedAt: now })
  }
  return claimed
}
