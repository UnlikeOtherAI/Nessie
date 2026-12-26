import type { Prisma, PrismaClient } from '@prisma/client'

import { ownCodexAllowsTeam, readTeamCodexApproval, teamCodexGrantsMatch,
  teamCodexPairingMatches } from './team-codex.js'

type Database = PrismaClient | Prisma.TransactionClient

/**
 * Whether a teammate's run may use the agent's local model: the agent is
 * team-visible in `teamId` and owned by the computer's custodian.
 * Local weights use the computer share. Codex instead needs the team's approval
 * for shared inference, plus the owner's grant on the current binding: a named
 * API profile lent on the computer, or their yes to this one agent using their
 * own Codex plan. No computer ACL can authorize either.
 */
export const localInferenceTeamShareAllows = async (db: Database, input: {
  agentId: string; hostId: string; organizationId: string; teamId: string
  preparedApproval?: string | null; bindingId?: string
}): Promise<boolean> => {
  const [agent, host] = await Promise.all([
    db.agent.findFirst({ where: { id: input.agentId, organizationId: input.organizationId, deletedAt: null,
      systemManaged: false, visibility: 'team', teamId: input.teamId },
      select: { ownerUserId: true, localInferenceBindingId: true } }),
    db.localInferenceHost.findFirst({ where: { id: input.hostId, organizationId: input.organizationId,
      role: { in: ['local_weights', 'local_cli'] }, revokedAt: null },
    select: { custodianUserId: true, executorId: true, cliEngine: true, cliProfileId: true, role: true, inventory: true,
      cliWithdrawnAt: true, pausedAt: true } }),
  ])
  if (!agent?.ownerUserId || !host?.executorId || agent.ownerUserId !== host.custodianUserId) return false
  if (host.role === 'local_cli') {
    if (!agent.localInferenceBindingId
      || (input.bindingId && agent.localInferenceBindingId !== input.bindingId)) return false
    const binding = await db.agentLocalInferenceBinding.findFirst({ where: {
      id: agent.localInferenceBindingId, hostId: input.hostId, organizationId: input.organizationId,
      agentId: input.agentId, status: 'active', scopeUserId: '', preparedEditorUserId: agent.ownerUserId,
    }, select: { modelName: true, manifestDigest: true, capabilitySnapshot: true } })
    if (!binding || !await teamCodexPairingMatches(db, { ...input, ownerUserId: agent.ownerUserId,
      executorId: host.executorId })) return false
    const live = input.preparedApproval === undefined ? await readTeamCodexApproval(db, input) : input.preparedApproval
    if (ownCodexAllowsTeam(host, binding, live)) return true
    if (host.pausedAt || host.cliWithdrawnAt) return false
    return teamCodexGrantsMatch(host, binding, live)
  }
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
