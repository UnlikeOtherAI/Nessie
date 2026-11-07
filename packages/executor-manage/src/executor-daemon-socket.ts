import type { PrismaClient } from '@prisma/client'

import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'

/**
 * What a daemon presents as the first message on its doorbell socket
 * (docs/executor-protocol/live-sessions.md → "The socket"): exactly the body
 * of its `POST /api/executor-daemon/commands/poll`, signed in the same `poll`
 * domain over the same three fields. The socket carries nothing a poll does
 * not already return, so it admits exactly who a poll admits.
 */
export type ExecutorDaemonSocketCredential = {
  connectionEpoch: string
  executorId: string
  observedAt: string
  signature: string
}

/**
 * The poll's own check: fresh `observedAt`, the executor online on this
 * connection epoch, and the machine key's signature. Throws the poll's
 * `ExecutorError` on refusal.
 */
export const authorizeExecutorDaemonSocket = async (
  prisma: PrismaClient,
  credential: ExecutorDaemonSocketCredential,
  now = new Date(),
): Promise<{ executorId: string; connectionEpoch: bigint }> => {
  const payload = {
    connectionEpoch: credential.connectionEpoch,
    executorId: credential.executorId,
    observedAt: credential.observedAt,
  }
  await authorizeExecutorDaemonControlCall(prisma, {
    ...payload, payload, signature: credential.signature, type: 'poll',
  }, async () => undefined, now)
  return { executorId: credential.executorId, connectionEpoch: BigInt(credential.connectionEpoch) }
}

/**
 * Whether a socket admitted on `connectionEpoch` still stands: the executor is
 * not removed or fenced and no newer connection replaced it. Asked
 * periodically, so a revoked or re-claimed machine's doorbell closes even when
 * it never reconnects to this replica.
 */
export const executorDaemonSocketIsCurrent = async (
  prisma: Pick<PrismaClient, 'executor'>,
  executorId: string,
  connectionEpoch: bigint,
): Promise<boolean> => {
  const executor = await prisma.executor.findUnique({
    where: { id: executorId },
    select: { activeConnectionEpoch: true, removedAt: true, status: true },
  })
  return Boolean(executor && !executor.removedAt && executor.status !== 'revoked'
    && executor.status !== 'paused' && executor.activeConnectionEpoch === connectionEpoch)
}
