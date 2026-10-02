import type { Prisma, PrismaClient } from '@prisma/client'
import { boardTaskPoolWhere, resolveTaskHomeBoard } from './board-placement.js'
import { lockTaskRowsThenProject } from './task-hierarchy.js'

class PoolChanged extends Error {}
export type BoardOrderChanged = { error: 'GROUP_CHANGED' }

/**
 * Placement writes touch a whole column, so they lock its board's task pool,
 * including the moving task's current board, before taking the project lock.
 * A new arrival or default-board change restarts discovery before any writes.
 * Provider writes belong outside this retry boundary. After an accepted provider
 * write, pool churn may delay reconciliation but cannot refuse the local move.
 * Other failures still propagate: this is not a remote/database atomic commit.
 */
export const withLockedBoardTaskPool = async <T>(
  prisma: PrismaClient,
  input: {
    projectId: string; organizationId: string; taskId: string; boardId: string
    /** Only a successful external write requires reconciliation past the local retry limit. */
    reconcileAcceptedWrite?: boolean
  },
  write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T | BoardOrderChanged> => {
  const scope = { projectId: input.projectId, organizationId: input.organizationId }
  const pool = async (db: PrismaClient | Prisma.TransactionClient) => {
    const source = await db.task.findFirst({ where: { id: input.taskId, ...scope },
      select: { boardId: true, projectId: true } })
    const home = source ? await resolveTaskHomeBoard(db, source) : null
    const boards = await db.board.findMany({
      where: { ...scope, id: { in: [...new Set([input.boardId, ...(home ? [home.id] : [])])] } },
      select: { id: true, isDefault: true },
    })
    const rows = await db.task.findMany({
      where: { ...scope, OR: [{ id: input.taskId }, ...boards.map(boardTaskPoolWhere)] }, select: { id: true },
    })
    return { rows, fingerprint: boards.map((board) => `${board.id}:${board.isDefault}`).sort().join(',') }
  }
  for (let attempt = 0; input.reconcileAcceptedWrite || attempt < 5; attempt += 1) {
    const snapshot = await pool(prisma)
    const ids = new Set(snapshot.rows.map((task) => task.id))
    try {
      return await prisma.$transaction(async (tx) => {
        await lockTaskRowsThenProject(tx, [...ids], input.projectId)
        const current = await pool(tx)
        if (current.fingerprint !== snapshot.fingerprint || current.rows.some((task) => !ids.has(task.id))) {
          throw new PoolChanged()
        }
        return write(tx)
      })
    } catch (error) {
      if (!(error instanceof PoolChanged)) throw error
    }
  }
  return { error: 'GROUP_CHANGED' }
}
