import type { PrismaClient } from '@prisma/client'
import { agentWorkingInTeamWhere, projectInTeamWhere } from '@nessie/db'
import {
  EXECUTOR_AUDIENCE_NAMED_MAXIMUM, IMPLEMENTED_EXECUTOR_OPERATION_KEYS, type ExecutorDaemonAudienceRequest,
} from '@nessie/schemas'
import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { resolveExecutorLocalTeam } from './folder-sync-authority.js'

/**
 * "Who can send work here", as the computer's grants say inside its team:
 * the agents allowed to use it, whether the whole team shares it, the people
 * it is shared with (by reference, the owner first) and the projects whose
 * members may use it. Names of people are not here: they are resolved at read
 * time through the owner's captured UOA proof by the caller, never copied.
 * A project's name is one of the facts anybody in its team may read, for a
 * protected project too, so every project is named.
 */
export type ExecutorAudienceFacts = {
  agents: Array<{ id: string; name: string }>
  everyoneInTeam: boolean
  organizationId: string
  ownerUserId: string
  /** The owner's captured proof, for resolving people's names as them; never an authority here. */
  pairingUoaIdentity: unknown
  /** Every person it is shared with directly, the owner first. */
  people: Array<{ isOwner: boolean; userId: string }>
  projects: Array<{ id: string; name: string }>
  /** The local team the computer is paired to. */
  teamId: string
}

/**
 * The signed `POST /api/executor-daemon/audience` read: admitted like every
 * other daemon control call (signature over its own `audience` domain,
 * connection lock, current epoch, freshness), then read under that lock.
 */
export const readExecutorAudience = async (
  prisma: PrismaClient,
  input: ExecutorDaemonAudienceRequest,
  now = new Date(),
): Promise<ExecutorAudienceFacts> => authorizeExecutorDaemonControlCall(prisma, {
  connectionEpoch: input.connectionEpoch,
  executorId: input.executorId,
  observedAt: input.observedAt,
  payload: { connectionEpoch: input.connectionEpoch, executorId: input.executorId, observedAt: input.observedAt },
  signature: input.signature,
  type: 'audience',
}, async (tx) => {
  const executor = await tx.executor.findUniqueOrThrow({
    where: { id: input.executorId },
    select: {
      organizationId: true, pairingOwnerUserId: true, pairingTeamId: true, pairingUoaIdentity: true, scopeKind: true,
      teamAccess: { select: { everyone: true, teamId: true } },
    },
  })
  const paired = await resolveExecutorLocalTeam(tx, executor)
  const teamId = paired?.id ?? executor.teamAccess?.teamId ?? null
  if (!teamId) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'This computer is not placed in a team.')
  }
  const ownerUserId = executor.pairingOwnerUserId
  const granted = { executorOperationGrants: { some: {
    executorId: input.executorId, state: 'allowed' as const, operationKey: { in: [...IMPLEMENTED_EXECUTOR_OPERATION_KEYS] },
  } } }
  const [agents, assignments, projects] = await Promise.all([
    tx.agent.findMany({
      where: {
        organizationId: executor.organizationId, deletedAt: null,
        // A private computer also needs the agent on its roster, as availability does.
        AND: [agentWorkingInTeamWhere(teamId), granted, ...(executor.scopeKind === 'private'
          ? [{ executorPrivateAssignments: { some: { executorId: input.executorId, principalKind: 'agent' as const } } }]
          : [])],
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
      take: EXECUTOR_AUDIENCE_NAMED_MAXIMUM,
    }),
    tx.executorPrivateAssignment.findMany({
      where: { executorId: input.executorId, principalKind: 'user', userId: { not: null } },
      orderBy: { createdAt: 'asc' },
      select: { userId: true },
    }),
    tx.executorProjectAccess.findMany({
      where: { executorId: input.executorId, project: { is: { deletedAt: null, AND: [projectInTeamWhere(teamId)] } } },
      orderBy: { project: { name: 'asc' } },
      select: { project: { select: { id: true, name: true } } },
      take: EXECUTOR_AUDIENCE_NAMED_MAXIMUM,
    }),
  ])
  const others = [...new Set(assignments.flatMap((entry) => entry.userId && entry.userId !== ownerUserId
    ? [entry.userId] : []))]
  return {
    agents: agents.map((agent) => ({ id: agent.id, name: agent.name })),
    everyoneInTeam: executor.teamAccess?.teamId === teamId && executor.teamAccess.everyone,
    organizationId: executor.organizationId,
    ownerUserId,
    pairingUoaIdentity: executor.pairingUoaIdentity,
    people: [{ isOwner: true, userId: ownerUserId }, ...others.map((userId) => ({ isOwner: false, userId }))],
    projects: projects.map(({ project }) => ({ id: project.id, name: project.name })),
    teamId,
  }
}, now)
