import { Prisma, type PrismaClient } from '@prisma/client'
import { lockTicketForWork } from './ticket-work-lock.js'

const busy = Symbol('ticket locked')
type Scope = { projectId: string | null; organizationId: string }

/**
 * Archive and default-board changes take the project before the ticket. Moves take the whole
 * board's tickets first. The archive trigger on comments also takes the project before the
 * foreign key check on the ticket. Never wait for the second row while holding the first.
 *
 * Each attempt locks its project and checks any board grant anew. Only lock acquisition
 * retries. Provider calls run outside this function and the callback runs at most once.
 */
export const withCommentScope = async <S extends Scope, T>(
  prisma: PrismaClient,
  taskId: string,
  mode: 'read' | 'write',
  lockScope: (tx: Prisma.TransactionClient) => Promise<S | null>,
  use: (tx: Prisma.TransactionClient, scope: S) => Promise<T>,
): Promise<T | null> => {
  const lock = mode === 'read' ? Prisma.sql`FOR SHARE` : Prisma.sql`FOR NO KEY UPDATE`
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await prisma.$transaction(async (tx): Promise<T | null | typeof busy> => {
      const scope = await lockScope(tx)
      if (!scope) return null
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM tasks WHERE id = ${taskId}::uuid AND organization_id = ${scope.organizationId}::uuid
          AND project_id IS NOT DISTINCT FROM ${scope.projectId}::uuid
        ${lock} SKIP LOCKED`
      if (rows.length) return use(tx, scope)
      const current = await tx.task.count({ where: {
        id: taskId, organizationId: scope.organizationId, projectId: scope.projectId,
      } })
      return current ? busy : null
    })
    if (result !== busy) return result
    // Standalone statement. A move can now take the project lock and finish.
    if (attempt < 4) {
      if (mode === 'read') await prisma.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId}::uuid FOR SHARE`
      else await lockTicketForWork(prisma, taskId)
    }
  }
  throw new Error('The ticket is busy. Refresh the ticket before retrying your comment.')
}

export const withCommentLocks = <T>(
  prisma: PrismaClient, task: Scope & { id: string }, write: (tx: Prisma.TransactionClient) => Promise<T>,
) => withCommentScope(prisma, task.id, 'write', async tx => {
  if (task.projectId) {
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${task.projectId}::uuid FOR UPDATE`
  }
  return task
}, write)
