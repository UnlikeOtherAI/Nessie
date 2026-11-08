import type { Prisma, PrismaClient } from '@prisma/client'

type Database = PrismaClient | Prisma.TransactionClient

/**
 * Whether a teammate's run may use the agent's local model: the agent is
 * team-visible in `teamId` and owned by the computer's custodian, the host is
 * a physical local-weights host or Claude Code or Codex on that computer
 * (`local_cli`, answered under the owner's own sign-in), and its computer is shared for use with
 * everyone in that team (`ExecutorTeamAccess.everyone`). The share is the
 * machine owner's authorization; this reads it live on every call and never
 * caches it. A personal ChatGPT host is never shared.
 */
export const localInferenceTeamShareAllows = async (db: Database, input: {
  agentId: string; hostId: string; organizationId: string; teamId: string
}): Promise<boolean> => {
  const [agent, host] = await Promise.all([
    db.agent.findFirst({ where: { id: input.agentId, organizationId: input.organizationId, deletedAt: null,
      systemManaged: false, visibility: 'team', teamId: input.teamId }, select: { ownerUserId: true } }),
    db.localInferenceHost.findFirst({ where: { id: input.hostId, organizationId: input.organizationId,
      role: { in: ['local_weights', 'local_cli'] }, revokedAt: null },
    select: { custodianUserId: true, executorId: true } }),
  ])
  if (!agent?.ownerUserId || !host?.executorId || agent.ownerUserId !== host.custodianUserId) return false
  const executor = await db.executor.findFirst({ where: { id: host.executorId, organizationId: input.organizationId,
    pairingOwnerUserId: host.custodianUserId, removedAt: null, status: { not: 'revoked' },
    teamAccess: { teamId: input.teamId, everyone: true } }, select: { id: true } })
  return executor !== null
}

/** The computer behind a local host and whether everyone in `teamId` may use it, for the model picker. */
export const localInferenceHostComputers = async (db: Database, input: {
  hostIds: string[]; organizationId: string; teamId?: string | null
}): Promise<Map<string, { executorId: string; label: string; sharedWithTeam: boolean }>> => {
  const hosts = await db.localInferenceHost.findMany({ where: { id: { in: input.hostIds },
    organizationId: input.organizationId, executorId: { not: null } },
  select: { id: true, executorId: true, custodianUserId: true } })
  const executors = await db.executor.findMany({ where: { id: { in: hosts.flatMap(host => host.executorId ?? []) },
    organizationId: input.organizationId, removedAt: null },
  select: { id: true, label: true, pairingOwnerUserId: true,
    teamAccess: { select: { teamId: true, everyone: true } } } })
  const computers = new Map<string, { executorId: string; label: string; sharedWithTeam: boolean }>()
  for (const host of hosts) {
    const executor = executors.find(entry => entry.id === host.executorId
      && entry.pairingOwnerUserId === host.custodianUserId)
    if (!executor) continue
    computers.set(host.id, { executorId: executor.id, label: executor.label,
      sharedWithTeam: Boolean(input.teamId && executor.teamAccess?.everyone
        && executor.teamAccess.teamId === input.teamId) })
  }
  return computers
}
