import type { Prisma, PrismaClient } from '@prisma/client'
import type { ExecutorCommandCancellation, ExecutorCommandCancellationTarget } from '@nessie/schemas'

/** Persist the request, never an invented terminal outcome. Stop does not wait for a machine receipt. */
export const requestExecutorCommandCancellation = async (
  prisma: Pick<PrismaClient, 'executorCommand'>,
  commandId: string,
  now = new Date(),
): Promise<void> => {
  await prisma.executorCommand.updateMany({
    where: { id: commandId, cancelRequestedAt: null, state: { in: ['leased', 'accepted', 'started', 'unknown_outcome'] } },
    data: { cancelRequestedAt: now },
  })
}

/** Called inside the signed poll's executor lock. A cancellation poll never leases another command. */
export const pollExecutorCommandCancellation = async (
  tx: Prisma.TransactionClient,
  executorId: string,
  target: ExecutorCommandCancellationTarget,
): Promise<ExecutorCommandCancellation | null> => {
  const command = await tx.executorCommand.findFirst({
    where: {
      id: target.commandId,
      binding: { executorId },
    },
    select: {
      argumentDigest: true, bindingId: true, cancelRequestedAt: true, payloadExpiresAt: true,
      state: true, toolCallId: true,
      binding: { select: { fence: true, capabilityRevision: { select: { revision: true } } } },
    },
  })
  if (!command?.cancelRequestedAt || command.state === 'result_acknowledged') return null
  if (command.argumentDigest !== target.argumentDigest || command.bindingId !== target.bindingId
    || command.toolCallId !== target.idempotencyKey || command.payloadExpiresAt?.toISOString() !== target.expiresAt
    || command.binding.fence.toString() !== target.bindingFence
    || command.binding.capabilityRevision.revision !== target.capabilityRevision) return null
  return { ...target, requestedAt: command.cancelRequestedAt.toISOString() }
}
