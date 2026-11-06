import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  ExecutorSoftwareStatusSchema,
  type AuthorizedActionContext, type ExecutorSoftwareStatus, type ExecutorSoftwareUpdateRequest,
} from '@nessie/schemas'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { lockExecutorMutation, requireManagedExecutor } from './executor-access-mutations.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { softwareUpdateRequestRecord as requestRecord } from './executor-software-records.js'

/** The person who connected the computer may request the vendor's next release, inside this team. */
export const requestExecutorSoftwareUpdate = (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string, now = new Date(),
): Promise<ExecutorSoftwareUpdateRequest> => prisma.$transaction(async tx => {
  await lockExecutorMutation(tx, executorId)
  await requireManagedExecutor(tx, actor, executorId)
  const executor = await tx.executor.findUniqueOrThrow({ where: { id: executorId }, select: {
    pairingOwnerUserId: true, softwareStatus: true, softwareUpdateRequest: true,
    softwareConnectionEpoch: true, activeConnectionEpoch: true, lastSeenAt: true, status: true,
  } })
  if (executor.pairingOwnerUserId !== actor.actor.actorId) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'Only the person who connected this computer may update it.')
  }
  const software = ExecutorSoftwareStatusSchema.safeParse(executor.softwareStatus)
  if (!software.success || !software.data.canInstall
    || executor.softwareConnectionEpoch !== executor.activeConnectionEpoch
    || executor.status !== 'online' || !executor.lastSeenAt || now.getTime() - executor.lastSeenAt.getTime() > 60_000) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_INVALID, 'This computer must report a connected, installed updater before it can update.')
  }
  const previous = requestRecord(executor.softwareUpdateRequest)
  if (previous && !previous.acceptedAt) return { requestId: previous.requestId, requestedAt: previous.requestedAt }
  const request = { requestId: randomUUID(), requestedAt: now.toISOString() }
  await tx.executor.update({ where: { id: executorId }, data: { softwareUpdateRequest: request } })
  await writeAuditEntryInTransaction(tx, {
    action: 'executor.software_update_requested', actorId: actor.actor.actorId, actorType: 'user',
    organizationId: actor.tenant.organizationId, outcome: 'success', requestId: actor.actionContext.requestId,
    resourceType: 'executor', resourceId: executorId, metadata: request,
  })
  return request
})

/** Called only after the heartbeat's machine signature and live connection epoch verify. */
export const recordExecutorSoftwareInTransaction = async (
  tx: Prisma.TransactionClient, input: { executorId: string; connectionEpoch: string; observedAt: Date;
    software?: ExecutorSoftwareStatus },
): Promise<{ softwareUpdateRequest?: ExecutorSoftwareUpdateRequest }> => {
  if (!input.software) return {}
  const software = ExecutorSoftwareStatusSchema.parse(input.software)
  const updated = await tx.executor.updateMany({
    where: { id: input.executorId, OR: [
      { softwareObservedAt: null }, { softwareObservedAt: { lt: input.observedAt } },
    ] },
    data: { softwareStatus: software, softwareObservedAt: input.observedAt,
      softwareConnectionEpoch: BigInt(input.connectionEpoch) },
  })
  const stored = await tx.executor.findUniqueOrThrow({ where: { id: input.executorId },
    select: { softwareUpdateRequest: true } })
  const request = requestRecord(stored.softwareUpdateRequest)
  if (!request || request.acceptedAt) return {}
  if (updated.count && software.requestId === request.requestId) {
    await tx.executor.update({ where: { id: input.executorId }, data: {
      softwareUpdateRequest: { ...request, acceptedAt: input.observedAt.toISOString() },
    } })
    return {}
  }
  return { softwareUpdateRequest: { requestId: request.requestId, requestedAt: request.requestedAt } }
}
