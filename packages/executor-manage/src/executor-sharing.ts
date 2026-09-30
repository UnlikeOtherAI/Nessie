import type { Prisma, PrismaClient } from '@prisma/client'
import { requireAdmittedTeamScope, writeAuditEntryInTransaction } from '@nessie/db'
import { readCurrentTeamDirectory } from '@nessie/runtime'
import type { AuthorizedActionContext, ExecutorSharingChange, ExecutorSharingView } from '@nessie/schemas'
import {
  lockExecutorMutation, requireManagedExecutor, setPrivateAssignmentInTransaction,
  removePrivateAssignmentInTransaction, nextAuthorizationRevision,
} from './executor-access-mutations.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { endExecutorConversationLeasesInTransaction, executorLeaseAuditActor, listLiveExecutorLeaseRefs } from './executor-conversation-lease.js'
import { closeExecutorCodingSessionsInTransaction } from './executor-coding-session-closes.js'

type Client = PrismaClient | Prisma.TransactionClient

const refused = () => new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'This team access is unavailable.')

const requireSharingTeam = async (
  prisma: Client, actor: AuthorizedActionContext, executorId: string, teamId: string,
) => {
  const scope = requireAdmittedTeamScope()
  if (scope.organizationId !== actor.tenant.organizationId || scope.teamId !== teamId
    || scope.principalKind !== 'user' || scope.principalId !== actor.actor.actorId) throw refused()
  await requireManagedExecutor(prisma, actor, executorId)
  const executor = await prisma.executor.findFirst({
    where: { id: executorId, organizationId: scope.organizationId, teamId: scope.teamId },
    include: { teamAccess: true },
  })
  if (!executor || (executor.teamAccess && executor.teamAccess.teamId !== teamId)
    || (executor.pairingTeamId && executor.pairingTeamId !== teamId
      && executor.pairingTeamId !== scope.externalTeamId)) {
    throw refused()
  }
  return executor
}

export const getExecutorSharing = async (
  prisma: Client, actor: AuthorizedActionContext, executorId: string, teamId: string,
): Promise<ExecutorSharingView> => {
  const executor = await requireSharingTeam(prisma, actor, executorId, teamId)
  const [people, projects, directory, candidates] = await Promise.all([
    prisma.executorPrivateAssignment.findMany({ where: { executorId, principalKind: 'user' },
      select: { userId: true, role: true }, orderBy: { createdAt: 'asc' } }),
    prisma.executorProjectAccess.findMany({ where: { executorId }, select: { projectId: true } }),
    readCurrentTeamDirectory(),
    prisma.project.findMany({ where: { teamId, organizationId: actor.tenant.organizationId,
      OR: [{ visibility: 'public' }, { members: { some: { userId: actor.actor.actorId } } }],
    }, select: { id: true, name: true } }),
  ])
  return {
    executorId, teamId, ownerUserId: executor.pairingOwnerUserId, everyone: executor.teamAccess?.everyone ?? false,
    people: people.flatMap((entry) => entry.userId ? [{
      userId: entry.userId,
      name: directory.find((member) => member.userId === entry.userId)?.displayName ?? 'Unavailable member', role: entry.role,
    }] : []),
    projects: projects.map((entry) => ({
      projectId: entry.projectId, name: candidates.find((p) => p.id === entry.projectId)?.name ?? 'Private project',
    })),
    availablePeople: directory.map((entry) => ({ userId: entry.userId, name: entry.displayName })),
    availableProjects: candidates.map((entry) => ({ projectId: entry.id, name: entry.name })),
  }
}

/** Sharing is an immediate human mutation. Its audit and revocation fences commit together. */
export const updateExecutorSharing = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { executorId: string; teamId: string; change: ExecutorSharingChange },
) => {
  const scope = requireAdmittedTeamScope()
  if (input.teamId !== scope.teamId || actor.tenant.organizationId !== scope.organizationId) throw refused()
  const change = input.change
  if (change.kind === 'person' && change.role
    && !(await readCurrentTeamDirectory()).some((member) => member.userId === change.userId)) throw refused()
  return prisma.$transaction(async (tx) => {
  const { executorId, teamId, change } = input
  await lockExecutorMutation(tx, executorId)
  const executor = await requireSharingTeam(tx, actor, executorId, teamId)
  const leases = await listLiveExecutorLeaseRefs(tx, executorId)
  await tx.executorTeamAccess.upsert({ where: { executorId }, create: { executorId, teamId }, update: {} })
  if (change.kind === 'person') {
    if (change.userId === executor.pairingOwnerUserId && change.role !== 'admin') throw refused()
    if (change.role) {
      await setPrivateAssignmentInTransaction(tx, actor, {
        executorId, assignment: { principalKind: 'user', userId: change.userId, role: change.role },
      })
    } else {
      if (change.userId === executor.pairingOwnerUserId) throw refused()
      await removePrivateAssignmentInTransaction(tx, actor, {
        executorId, principal: { principalKind: 'user', userId: change.userId },
      })
    }
  } else {
    await tx.executorTeamAccess.upsert({ where: { executorId },
      create: { executorId, teamId, everyone: change.kind === 'team' && change.enabled },
      update: change.kind === 'team' ? { everyone: change.enabled } : {},
    })
    if (change.kind === 'project') {
      const project = await tx.project.findFirst({ where: { id: change.projectId, teamId,
        organizationId: actor.tenant.organizationId,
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
