import { Prisma, type PrismaClient } from '@prisma/client'
import { lockTicketForWork } from './ticket-work-lock.js'

class BusyTicket extends Error {
  constructor(readonly taskId: string, readonly mode: 'read' | 'write') { super('Ticket lock unavailable') }
}
type Scope = { projectId: string | null; organizationId: string }

/**
 * Archive and default-board changes take the project before the ticket. Moves take the whole
 * board's tickets first. The archive trigger on comments also takes the project before the
 * foreign key check on the ticket. Never wait for the second row while holding the first.
 *
 * Recheck authority on each attempt. Call lockTicket after checking scope, before any write.
 * Only an unavailable row lock causes a retry. Never run external effects in this transaction.
 */
export const withTicketTransaction = async <T>(
  prisma: PrismaClient,
  run: (tx: Prisma.TransactionClient,
    lockTicket: (id: string, scope: Scope, mode: 'read' | 'write') => Promise<boolean>) => Promise<T>,
): Promise<T> => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await prisma.$transaction(tx => run(tx, async (id, scope, mode) => {
        const lock = mode === 'read' ? Prisma.sql`FOR SHARE` : Prisma.sql`FOR NO KEY UPDATE`
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM tasks WHERE id = ${id}::uuid AND organization_id = ${scope.organizationId}::uuid
            AND project_id IS NOT DISTINCT FROM ${scope.projectId}::uuid
          ${lock} SKIP LOCKED`
        if (rows.length) return true
        const current = await tx.task.count({ where: {
          id, organizationId: scope.organizationId, projectId: scope.projectId,
        } })
        if (current) throw new BusyTicket(id, mode)
        return false
      }))
    } catch (error) {
      if (!(error instanceof BusyTicket)) throw error
      if (attempt === 4) break
      // The transaction released the project, board and grant. The move can now finish.
      if (error.mode === 'read') {
        await prisma.$queryRaw`SELECT id FROM tasks WHERE id = ${error.taskId}::uuid FOR SHARE`
      } else await lockTicketForWork(prisma, error.taskId)
    }
  }
  throw new Error('The ticket is busy. Refresh the ticket before retrying.')
}

export const withCommentScope = <S extends Scope, T>(
  prisma: PrismaClient,
  taskId: string,
  mode: 'read' | 'write',
  lockScope: (tx: Prisma.TransactionClient) => Promise<S | null>,
  use: (tx: Prisma.TransactionClient, scope: S) => Promise<T>,
) => withTicketTransaction<T | null>(prisma, async (tx, lockTicket) => {
  const scope = await lockScope(tx)
  if (!scope || !await lockTicket(taskId, scope, mode)) return null
  return use(tx, scope)
})

export const withCommentLocks = <T>(
  prisma: PrismaClient, task: Scope & { id: string }, write: (tx: Prisma.TransactionClient) => Promise<T>,
) => withCommentScope(prisma, task.id, 'write', async tx => {
  if (task.projectId) {
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${task.projectId}::uuid FOR UPDATE`
  }
  return task
}, write)
