import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf, writeAuditEntryInTransaction } from '@nessie/db'
import type { AuthorizedActionContext, ExecutorSharingChange, ExecutorSharingView } from '@nessie/schemas'
import {
  lockExecutorMutation, requireManagedExecutor, setPrivateAssignmentInTransaction,
  removePrivateAssignmentInTransaction, nextAuthorizationRevision,
} from './executor-access-mutations.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { endExecutorConversationLeasesInTransaction, executorLeaseAuditActor, listLiveExecutorLeaseRefs } from './executor-conversation-lease.js'
import { closeExecutorCodingSessionsInTransaction } from './executor-coding-session-closes.js'
import { readExecutorSharingPeople, type PreparedExecutorSharingPeople } from './executor-sharing-people.js'
import { currentExecutorAssignmentPeople, lockExecutorAssignmentAuthority,
  prepareExecutorAssignmentActor } from './executor-private-assignment-authority.js'

type Client = PrismaClient | Prisma.TransactionClient

const refused = () => new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'This team access is unavailable.')

const requireSharingTeam = async (
  prisma: Client, actor: AuthorizedActionContext, executorId: string, teamId: string,
) => {
  await requireManagedExecutor(prisma, actor, executorId)
  if (teamId !== selectedTeamIdOf(actor.tenant)) throw refused()
  const [team, executor] = await Promise.all([
    prisma.team.findFirst({ where: {
      id: teamId, systemManaged: false, project: { organizationId: actor.tenant.organizationId },
      ...(actor.actionContext.uoaIdentity ? {} : { members: { some: { userId: actor.actor.actorId } } }),
    }, select: { id: true, externalTeamId: true } }),
    prisma.executor.findUniqueOrThrow({ where: { id: executorId }, include: { teamAccess: true } }),
  ])
  if (!team || (executor.teamAccess && executor.teamAccess.teamId !== teamId)
    || (executor.pairingTeamId && executor.pairingTeamId !== teamId
      && executor.pairingTeamId !== team.externalTeamId)) {
    throw refused()
  }
  return executor
}

export const getExecutorSharing = async (
  prisma: Client, actor: AuthorizedActionContext, executorId: string, teamId: string,
  preparedPeople?: PreparedExecutorSharingPeople,
): Promise<ExecutorSharingView> => {
  const executor = await requireSharingTeam(prisma, actor, executorId, teamId)
  const canonicalPeople = actor.actionContext.uoaIdentity ? readExecutorSharingPeople(preparedPeople, actor) : null
  const [people, projects, members, candidates] = await Promise.all([
    currentExecutorAssignmentPeople(prisma, actor, executorId, preparedPeople),
    prisma.executorProjectAccess.findMany({ where: { executorId }, select: { projectId: true } }),
    canonicalPeople ? [] : prisma.teamMember.findMany({ where: { teamId, user: {
      organizationMembers: { some: { organizationId: actor.tenant.organizationId, deactivatedAt: null } },
    } }, include: { user: { select: { displayName: true, uoaSub: true } } } }),
    prisma.project.findMany({ where: { teamId, organizationId: actor.tenant.organizationId, channelRoot: false,
      OR: [{ visibility: 'public' }, { members: { some: { userId: actor.actor.actorId } } }],
    }, select: { id: true, name: true } }),
  ])
  return {
    executorId, teamId, ownerUserId: executor.pairingOwnerUserId, everyone: executor.teamAccess?.everyone ?? false,
    people: people.flatMap((entry) => entry.userId ? [{
      userId: entry.userId, name: canonicalPeople?.find(person => person.userId === entry.userId)?.name
        ?? members.find(person => person.userId === entry.userId)?.user.displayName ?? null, role: entry.role,
    }] : []),
    projects: projects.map((entry) => ({
      projectId: entry.projectId, name: candidates.find((p) => p.id === entry.projectId)?.name ?? 'Private project',
    })),
    availablePeople: canonicalPeople?.map(({ userId, name }) => ({ userId, name })) ?? members.map((entry) => ({
      userId: entry.userId, name: entry.user.uoaSub ? null : entry.user.displayName,
    })),
    availableProjects: candidates.map((entry) => ({ projectId: entry.id, name: entry.name })),
  }
}

/** Sharing is an immediate human mutation. Its audit and revocation fences commit together. */
export const updateExecutorSharing = async (
  prisma: PrismaClient, source: AuthorizedActionContext,
  input: { executorId: string; teamId: string; change: ExecutorSharingChange },
  preparedPeople?: PreparedExecutorSharingPeople,
) => {
  const actor = await prepareExecutorAssignmentActor(prisma, source)
  return prisma.$transaction(async (tx) => {
  const { executorId, teamId, change } = input
  await lockExecutorMutation(tx, executorId)
  await lockExecutorAssignmentAuthority(tx, actor, change.kind === 'person' ? [change.userId] : [])
  const executor = await requireSharingTeam(tx, actor, executorId, teamId)
  const canonicalPeople = actor.actionContext.uoaIdentity ? readExecutorSharingPeople(preparedPeople, actor) : null
  const leases = await listLiveExecutorLeaseRefs(tx, executorId)
  await tx.executorTeamAccess.upsert({ where: { executorId }, create: { executorId, teamId }, update: {} })
  if (change.kind === 'person') {
    if (change.userId === executor.pairingOwnerUserId && change.role !== 'admin') throw refused()
    if (change.role) {
      const member = canonicalPeople ? canonicalPeople.some(person => person.userId === change.userId)
        : await tx.teamMember.findFirst({ where: { teamId, userId: change.userId,
        user: { organizationMembers: { some: { organizationId: actor.tenant.organizationId, deactivatedAt: null } } },
      } })
      if (!member) throw refused()
      await setPrivateAssignmentInTransaction(tx, actor, {
        executorId, assignment: { principalKind: 'user', userId: change.userId, role: change.role },
      }, preparedPeople)
    } else {
      if (change.userId === executor.pairingOwnerUserId) throw refused()
      await removePrivateAssignmentInTransaction(tx, actor, {
        executorId, principal: { principalKind: 'user', userId: change.userId },
      }, preparedPeople)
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
}
