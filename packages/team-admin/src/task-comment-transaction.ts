import type { Prisma, PrismaClient } from '@prisma/client'
import { lockTicketForWork } from './ticket-work-lock.js'

const busy = Symbol('ticket locked')

/**
 * Archive and default-board changes take the project before the ticket. Moves take the whole
 * board's tickets first. The archive trigger on comments also takes the project before the
 * foreign key check on the ticket. Never wait for the second row while holding the first.
 *
 * Only lock acquisition retries. Provider calls run outside this function and the write callback
 * runs at most once, with the current ticket still in its original project.
 */
export const withCommentLocks = async <T>(
  prisma: PrismaClient,
  task: { id: string; projectId: string | null; organizationId: string },
  write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T | null> => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await prisma.$transaction(async (tx): Promise<T | null | typeof busy> => {
      if (task.projectId) {
        await tx.$queryRaw`SELECT id FROM projects WHERE id = ${task.projectId}::uuid FOR UPDATE`
      }
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM tasks WHERE id = ${task.id}::uuid AND organization_id = ${task.organizationId}::uuid
          AND project_id IS NOT DISTINCT FROM ${task.projectId}::uuid
        FOR NO KEY UPDATE SKIP LOCKED`
      if (rows.length) return write(tx)
      const current = await tx.task.count({ where: {
        id: task.id, organizationId: task.organizationId, projectId: task.projectId,
      } })
      return current ? busy : null
    })
    if (result !== busy) return result
    // Standalone statement. A move can now take the project lock and finish.
    if (attempt < 4) await lockTicketForWork(prisma, task.id)
  }
  throw new Error('The ticket is busy. Refresh the ticket before retrying your comment.')
}
