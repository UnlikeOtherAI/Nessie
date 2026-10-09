import type { Prisma, PrismaClient } from '@prisma/client'
import type { BoardMutationError } from './board-structure.js'

/** Configuration and column edits serialize on the same project, then re-read provider ownership. */
export const withEditableBoardColumns = async <T>(
  prisma: PrismaClient, boardId: string, write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T | BoardMutationError> => prisma.$transaction(async tx => {
  const board = await tx.board.findUnique({ where: { id: boardId }, select: { projectId: true } })
  if (!board) return { error: 'BOARD_NOT_FOUND' }
  await tx.$queryRaw`SELECT id FROM projects WHERE id = ${board.projectId}::uuid FOR UPDATE`
  const current = await tx.board.findUnique({ where: { id: boardId },
    select: { managedSourceId: true, archivedAt: true } })
  if (!current) return { error: 'BOARD_NOT_FOUND' }
  if (current.managedSourceId) return { error: 'COLUMN_MANAGED' }
  if (current.archivedAt) return { error: 'BOARD_ARCHIVED' }
  return write(tx)
})
