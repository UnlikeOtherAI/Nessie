import type { Prisma, PrismaClient } from '@prisma/client'

import { boardTaskPoolWhere } from './board-placement.js'

/**
 * Tuck completed work behind the Archived toggle. One explicit project, never
 * an organisation-wide implicit set.
 *
 * `boardId` narrows further, to one board's own tickets — the Archive control
 * lives on a board's Done column, and a board owns its tickets, so a click
 * there must not reach another board's completed work. Omitted, it archives
 * the whole project, which is what the personal assistant's
 * `ticket_archive_done` asks for by naming a project and no board.
 */
export const archiveProjectDoneTasks = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    projectId: string
    boardId?: string | null
    olderThanDays?: number | null
  },
): Promise<{ count: number } | { error: 'BOARD_NOT_FOUND' }> => {
  let pool: Prisma.TaskWhereInput = {}
  if (input.boardId) {
    const board = await prisma.board.findFirst({
      where: { id: input.boardId, projectId: input.projectId },
      select: { id: true, isDefault: true },
    })
    if (!board) return { error: 'BOARD_NOT_FOUND' }
    pool = boardTaskPoolWhere(board)
  }
  const now = new Date()
  const cutoff = input.olderThanDays && input.olderThanDays > 0
    ? new Date(now.getTime() - input.olderThanDays * 86_400_000)
    : null
  const { count } = await prisma.task.updateMany({
    where: { organizationId: input.organizationId, projectId: input.projectId, status: 'done', archivedAt: null, ...pool, ...(cutoff ? { updatedAt: { lt: cutoff } } : {}) },
    data: { archivedAt: now },
  })
  return { count }
}
