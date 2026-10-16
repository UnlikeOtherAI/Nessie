import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { lockExecutorMutation, requireManagedExecutor } from './executor-access-mutations.js'
import { prepareExecutorAuthorizationRead } from './executor-access.js'

/**
 * Renames a computer as Nessie shows it. The name is a label only — it fences
 * nothing and grants nothing — so it takes the lifecycle's own manage check
 * and no confirmation, and its audit entry commits with it.
 */
export const renameExecutor = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: { executorId: string; label: string },
): Promise<{ label: string }> => {
  const authorizationRead = await prepareExecutorAuthorizationRead(prisma, actor)
  return prisma.$transaction(async (tx) => {
  await lockExecutorMutation(tx, input.executorId)
  await requireManagedExecutor(tx, actor, input.executorId, authorizationRead)
  const before = await tx.executor.findUniqueOrThrow({ where: { id: input.executorId }, select: { label: true } })
  const label = input.label.trim()
  await tx.executor.update({ where: { id: input.executorId }, data: { label } })
  await writeAuditEntryInTransaction(tx, {
    action: 'executor.renamed', actorId: actor.actor.actorId, actorType: 'user',
    organizationId: actor.tenant.organizationId, outcome: 'success',
    requestId: actor.actionContext.requestId, resourceType: 'executor', resourceId: input.executorId,
    metadata: { from: before.label, to: label } as Prisma.InputJsonValue,
  })
  return { label }
  })
}
