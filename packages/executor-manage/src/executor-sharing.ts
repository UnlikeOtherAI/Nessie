import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf, writeAuditEntryInTransaction } from '@nessie/db'
import type { AuthorizedActionContext, ExecutorSharingChange, ExecutorSharingView } from '@nessie/schemas'
import {
  lockExecutorMutation, requireManagedExecutor, setPrivateAssignmentInTransaction,
  removePrivateAssignmentInTransaction, nextAuthorizationRevision,
} from './executor-access-mutations.js'
import type { ExecutorAuthorizationRead } from './executor-access.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { endExecutorConversationLeasesInTransaction, executorLeaseAuditActor, listLiveExecutorLeaseRefs } from './executor-conversation-lease.js'
import { closeExecutorCodingSessionsInTransaction } from './executor-coding-session-closes.js'

type Client = PrismaClient | Prisma.TransactionClient

export type ExecutorTeamPerson = {
  userId: string
  displayName: string | null
  email: string | null
  orgRole: string | null
  teamRole: string | null
}

export type AuthorizeCurrentExecutorTeamPeople = (
  tx: Prisma.TransactionClient,
  input: {
    actorUserId: string
    organizationId: string
    subjectUserId: string
    teamId: string
    uoaIdentity: AuthorizedActionContext['actionContext']['uoaIdentity']
  },
) => Promise<{ actor: ExecutorTeamPerson; subject: ExecutorTeamPerson | null } | null>

const refused = () => new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'This team access is unavailable.')

const requireSharingBinding = async (
  prisma: Client, actor: AuthorizedActionContext, executorId: string, teamId: string,
) => {
  const [team, executor] = await Promise.all([
    prisma.team.findFirst({ where: {
      id: teamId, systemManaged: false, project: { organizationId: actor.tenant.organizationId },
    }, select: { id: true, externalTeamId: true } }),
    prisma.executor.findUniqueOrThrow({ where: { id: executorId }, include: { teamAccess: true } }),
  ])
  if (teamId !== selectedTeamIdOf(actor.tenant) || !team
    || (executor.teamAccess && executor.teamAccess.teamId !== teamId)
    || (executor.pairingTeamId && executor.pairingTeamId !== teamId
      && executor.pairingTeamId !== team.externalTeamId)) {
    throw refused()
  }
  return executor
}

const requireSharingTeam = async (
  prisma: Client, actor: AuthorizedActionContext, executorId: string, teamId: string,
  people: readonly ExecutorTeamPerson[],
) => {
  await requireManagedExecutor(prisma, actor, executorId)
  const executor = await requireSharingBinding(prisma, actor, executorId, teamId)
  if (!people.some((person) => person.userId === actor.actor.actorId)) throw refused()
  return executor
}

export const getExecutorSharing = async (
  prisma: Client, actor: AuthorizedActionContext, executorId: string, teamId: string,
  people: readonly ExecutorTeamPerson[],
): Promise<ExecutorSharingView> => {
  const executor = await requireSharingTeam(prisma, actor, executorId, teamId, people)
  const [assignments, projects, candidates] = await Promise.all([
    prisma.executorPrivateAssignment.findMany({ where: { executorId, principalKind: 'user' },
      select: { role: true, userId: true }, orderBy: { createdAt: 'asc' } }),
    prisma.executorProjectAccess.findMany({ where: { executorId }, select: { projectId: true } }),
    prisma.project.findMany({ where: { teamId, organizationId: actor.tenant.organizationId, channelRoot: false,
      OR: [{ visibility: 'public' }, { members: { some: { userId: actor.actor.actorId } } }],
    }, select: { id: true, name: true } }),
  ])
  return {
    executorId, teamId, ownerUserId: executor.pairingOwnerUserId, everyone: executor.teamAccess?.everyone ?? false,
    people: assignments.flatMap((entry) => {
      if (!entry.userId) return []
      const person = people.find((candidate) => candidate.userId === entry.userId)
      return person ? [{ userId: entry.userId, name: person.displayName, role: entry.role }] : []
    }),
    projects: projects.map((entry) => {
      const accessibleProject = candidates.find((project) => project.id === entry.projectId)
      return {
        projectId: entry.projectId,
        name: accessibleProject?.name ?? null,
        nameRedacted: !accessibleProject,
      }
    }),
    availablePeople: people.map((entry) => ({ userId: entry.userId, name: entry.displayName })),
    availableProjects: candidates.map((entry) => ({ projectId: entry.id, name: entry.name })),
  }
}

/** Sharing is an immediate human mutation. Its audit and revocation fences commit together. */
export const updateExecutorSharing = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { executorId: string; teamId: string; change: ExecutorSharingChange },
  authorizationRead: ExecutorAuthorizationRead,
  authorizeCurrentTeamPeople: AuthorizeCurrentExecutorTeamPeople,
) => prisma.$transaction(async (tx) => {
  const { executorId, teamId, change } = input
  await lockExecutorMutation(tx, executorId)
  await requireManagedExecutor(tx, actor, executorId, authorizationRead)
  const executor = await requireSharingBinding(tx, actor, executorId, teamId)
  const currentPeople = await authorizeCurrentTeamPeople(tx, {
    actorUserId: actor.actor.actorId,
    organizationId: actor.tenant.organizationId,
    subjectUserId: change.kind === 'person' ? change.userId : actor.actor.actorId,
    teamId,
    uoaIdentity: actor.actionContext.uoaIdentity,
  })
  if (!currentPeople || currentPeople.actor.userId !== actor.actor.actorId) throw refused()
  const leases = await listLiveExecutorLeaseRefs(tx, executorId)
  await tx.executorTeamAccess.upsert({ where: { executorId }, create: { executorId, teamId }, update: {} })
  if (change.kind === 'person') {
    if (change.userId === executor.pairingOwnerUserId && change.role !== 'admin') throw refused()
    if (change.role) {
      if (currentPeople.subject?.userId !== change.userId) throw refused()
      await setPrivateAssignmentInTransaction(tx, actor, {
        executorId, assignment: { principalKind: 'user', userId: change.userId, role: change.role },
      }, authorizationRead)
    } else {
      if (change.userId === executor.pairingOwnerUserId) throw refused()
      await removePrivateAssignmentInTransaction(tx, actor, {
        executorId, principal: { principalKind: 'user', userId: change.userId },
      }, authorizationRead)
    }
  } else {
    await tx.executorTeamAccess.upsert({ where: { executorId },
      create: { executorId, teamId, everyone: change.kind === 'team' && change.enabled },
      update: change.kind === 'team' ? { everyone: change.enabled } : {},
    })
    if (change.kind === 'project') {
      const project = await tx.project.findFirst({ where: { id: change.projectId, teamId,
        organizationId: actor.tenant.organizationId, channelRoot: false,
        ...(change.enabled ? { OR: [{ visibility: 'public' }, { members: { some: { userId: actor.actor.actorId } } }] } : {}),
      }, select: { id: true } })
      if (!project) throw refused()
      if (change.enabled) await tx.executorProjectAccess.upsert({
        where: { executorId_projectId: { executorId, projectId: project.id } },
        create: { executorId, projectId: project.id }, update: {},
      })
      else await tx.executorProjectAccess.deleteMany({ where: { executorId, projectId: project.id } })
    }
    await nextAuthorizationRevision(tx, executorId)
    if (!change.enabled) {
      await endExecutorConversationLeasesInTransaction(tx, {
        actor: executorLeaseAuditActor(actor), endedByUserId: actor.actor.actorId,
        reason: 'access_revoked', where: { executorId },
      })
      await closeExecutorCodingSessionsInTransaction(tx, {
        executorId, reason: 'access_revoked', requestedByUserId: actor.actor.actorId,
      })
    }
  }
  await writeAuditEntryInTransaction(tx, {
    action: 'executor.sharing.updated', actorId: actor.actor.actorId, actorType: 'user',
    organizationId: actor.tenant.organizationId, outcome: 'success',
    requestId: actor.actionContext.requestId, resourceType: 'executor', resourceId: executorId,
    metadata: { teamId, change } as Prisma.InputJsonValue,
  })
  const remaining = new Set((await listLiveExecutorLeaseRefs(tx, executorId)).map((entry) => entry.id))
  return leases.filter((entry) => !remaining.has(entry.id))
})
