import type { PrismaClient } from '@prisma/client'
import type { ExecutorDaemonTeamsRequest } from '@nessie/schemas'
import { verifyExecutorDaemonSignature } from './executor-daemon-proof.js'
import { EXECUTOR_HEARTBEAT_FRESHNESS_MS } from './executor-liveness.js'

export type VerifiedExecutorTeamEntry = { id: string; organizationId: string; pairingTeamId: string | null }

/**
 * The entries of `POST /api/executor-daemon/teams` that prove their executor:
 * each signed by that executor's own machine key under
 * `nessie.executor.daemon.teams.v1` over `{ executorId, observedAt }`, fresh
 * within the daemon freshness window, for a paired executor that is not
 * revoked. No daemon connection is needed — the apps ask while a team is
 * stopped — and nothing is written. An entry that does not verify is left
 * out, never refused, so one stale team never hides the others.
 */
export const verifyExecutorTeamEntries = async (
  prisma: PrismaClient,
  request: ExecutorDaemonTeamsRequest,
  now = new Date(),
): Promise<VerifiedExecutorTeamEntry[]> => {
  const executors = new Map((await prisma.executor.findMany({
    where: {
      id: { in: request.entries.map((entry) => entry.executorId) },
      status: { notIn: ['revoked', 'pending_pairing'] },
    },
    select: { id: true, machinePublicKey: true, organizationId: true, pairingTeamId: true },
  })).map((executor) => [executor.id, executor]))
  return request.entries.flatMap(({ signature, ...payload }) => {
    const executor = executors.get(payload.executorId)
    const observedAt = Date.parse(payload.observedAt)
    if (!executor?.machinePublicKey || !Number.isFinite(observedAt)
      || Math.abs(now.getTime() - observedAt) > EXECUTOR_HEARTBEAT_FRESHNESS_MS
      || !verifyExecutorDaemonSignature(executor.machinePublicKey, 'teams', payload, signature)) return []
    return [{ id: executor.id, organizationId: executor.organizationId, pairingTeamId: executor.pairingTeamId }]
  })
}
