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
): Promise<ExecutorCommandCancellation | null> =>
  (await pollExecutorCommandCancellations(tx, executorId, [target]))[0] ?? null

/**
 * The cancellations for the commands a poll names as held, in one read: each
 * is the target exactly as named plus when it was asked for, and only for a
 * command whose every delivered field still matches (the daemon ignores any
 * other).
 */
export const pollExecutorCommandCancellations = async (
  tx: Prisma.TransactionClient,
  executorId: string,
  targets: readonly ExecutorCommandCancellationTarget[],
): Promise<ExecutorCommandCancellation[]> => {
  if (targets.length === 0) return []
  const commands = await tx.executorCommand.findMany({
    where: { id: { in: targets.map((target) => target.commandId) }, binding: { executorId } },
    select: {
      id: true, argumentDigest: true, bindingId: true, cancelRequestedAt: true, payloadExpiresAt: true,
      state: true, toolCallId: true,
      binding: { select: {
        fence: true, capabilityRevision: { select: { revision: true } },
        run: { select: { cancelRequestedAt: true, pauseRequestedAt: true } },
      } },
    },
  })
  const byId = new Map(commands.map((command) => [command.id, command]))
  const cancellations: ExecutorCommandCancellation[] = []
  for (const target of targets) {
    const command = byId.get(target.commandId)
    if (!command || command.state === 'result_acknowledged') continue
    if (command.argumentDigest !== target.argumentDigest || command.bindingId !== target.bindingId
      || command.toolCallId !== target.idempotencyKey || command.payloadExpiresAt?.toISOString() !== target.expiresAt
      || command.binding.fence.toString() !== target.bindingFence
      || command.binding.capabilityRevision.revision !== target.capabilityRevision) continue
    const requestedAt = command.cancelRequestedAt
      ?? command.binding.run.cancelRequestedAt ?? command.binding.run.pauseRequestedAt
    if (!requestedAt) continue
    // The worker may have died, or lost its database write, after the run's
    // durable Stop/Pause flag was seen. Recover that exact request here too.
    if (!command.cancelRequestedAt) await requestExecutorCommandCancellation(tx, command.id, requestedAt)
    cancellations.push({ ...target, requestedAt: requestedAt.toISOString() })
  }
  return cancellations
}
