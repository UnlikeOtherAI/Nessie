import type { PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { ExecutorSoftwareStatusSchema, ExecutorSoftwareUpdateRequestSchema, type AuthorizedActionContext,
  type ExecutorSoftwareUpdateRequest } from '@nessie/schemas'

import { lockExecutorMutation, requireManagedExecutor } from './executor-access-mutations.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { pendingExecutorSoftwareUpdate } from './executor-software-status.js'

/** A manager may request the installed coordinator's chosen release, never a URL, policy or command. */
export const requestExecutorSoftwareUpdate = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { executorId: string; requestId: string }, now = new Date(),
): Promise<ExecutorSoftwareUpdateRequest> => prisma.$transaction(async tx => {
  await lockExecutorMutation(tx, input.executorId)
  await requireManagedExecutor(tx, actor, input.executorId)
  const row = await tx.executor.findUniqueOrThrow({ where: { id: input.executorId },
    select: { software: true, softwareUpdateRequest: true, status: true } })
  const status = ExecutorSoftwareStatusSchema.safeParse(row.software)
  if (row.status === 'revoked' || row.status === 'pending_pairing' || !status.success || !status.data.canInstall) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.UPDATE_UNAVAILABLE,
      'This computer cannot install an update through Nessie. Check its local update settings.')
  }
  const pending = pendingExecutorSoftwareUpdate(row)
  if (pending) return pending
  const previous = ExecutorSoftwareUpdateRequestSchema.safeParse(row.softwareUpdateRequest)
  if (previous.success && previous.data.requestId === input.requestId) return previous.data
  const request = { requestId: input.requestId, requestedAt: now.toISOString() }
  await tx.executor.update({ where: { id: input.executorId }, data: { softwareUpdateRequest: request } })
  await writeAuditEntryInTransaction(tx, {
    action: 'executor.update_requested', actorId: actor.actor.actorId, actorType: 'user',
    organizationId: actor.tenant.organizationId, outcome: 'success',
    requestId: actor.actionContext.requestId, resourceType: 'executor', resourceId: input.executorId,
    metadata: { requestId: request.requestId },
  })
  return request
})
