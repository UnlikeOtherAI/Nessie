import type { Prisma, PrismaClient } from '@prisma/client'

import { executorHeartbeatCutoff } from '@nessie/db'
export { EXECUTOR_HEARTBEAT_FRESHNESS_MS, executorHeartbeatCutoff } from '@nessie/db'

type ExecutorLivenessStore = Pick<PrismaClient, 'executor'>

type ExecutorLivenessScope =
  | { executorId: string; organizationId?: never }
  | { executorId?: never; organizationId: string }

/**
 * Whether work may be placed on a machine now: online, heard from inside the
 * freshness window, not removed, and not paused by its owner on the computer.
 * A paused machine stays connected but refuses new work itself, so placement
 * treats it as away and the work waits, exactly as for an offline one.
 */
export const executorTakesWork = (
  executor: { lastSeenAt: Date | null; ownerPausedAt: Date | null; removedAt?: Date | null; status: string } | null,
  now: Date,
): boolean => Boolean(executor && !executor.removedAt && executor.status === 'online'
  && executor.ownerPausedAt === null && executor.lastSeenAt && executor.lastSeenAt >= executorHeartbeatCutoff(now))

/**
 * Persist the liveness transition with the timestamp predicate on the write.
 * A heartbeat or claim racing this update therefore wins only when it writes a
 * genuinely fresh `lastSeenAt`; an old snapshot cannot knock it back offline.
 */
export const expireStaleExecutorHeartbeats = async (
  prisma: ExecutorLivenessStore | Prisma.TransactionClient,
  scope: ExecutorLivenessScope,
  now = new Date(),
): Promise<number> => {
  const expired = await prisma.executor.updateMany({
    where: {
      ...(scope.executorId ? { id: scope.executorId } : {}),
      ...(scope.organizationId ? { organizationId: scope.organizationId } : {}),
      status: 'online',
      OR: [
        { lastSeenAt: null },
        { lastSeenAt: { lt: executorHeartbeatCutoff(now) } },
      ],
    },
    data: {
      status: 'offline',
      statusDetail: 'Executor heartbeat expired.',
    },
  })
  return expired.count
}
