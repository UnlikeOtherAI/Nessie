import { resolveExecutorSharedAccess } from './executor-shared-access.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { resolveLiveEntitlements, type LiveEntitlements } from '@nessie/runtime'

export type ExecutorHumanAccess = {
  organizationRole: string | null
  privateAssignment: 'none' | 'use' | 'admin'
  projectRole: 'owner' | 'admin' | 'member' | 'viewer' | null
}

type ExecutorAccessRow = {
  id: string
  projectId: string | null
  scopeKind: 'private' | 'project' | 'organization'
}

export const requireHumanActor = (actorContext: AuthorizedActionContext): string | null =>
  actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null

export const resolveExecutorActorEntitlements = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; userId: string; uoaIdentity?: AuthorizedActionContext['actionContext']['uoaIdentity'] },
): Promise<LiveEntitlements> => resolveLiveEntitlements(prisma, {
  allowStoredIdentity: !input.uoaIdentity,
  organizationId: input.organizationId,
  uoaIdentity: input.uoaIdentity,
  userId: input.userId,
})

export const executorHasLiveTeamEntitlement = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; userId: string },
  entitlements: LiveEntitlements,
): Promise<boolean> => {
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { id: true },
  })
  if (!team || entitlements.kind === 'denied') return false
  return entitlements.kind === 'uoa'
    ? entitlements.teamIds.includes(input.teamId)
    : Boolean(await prisma.teamMember.findUnique({
      where: { teamId_userId: { teamId: input.teamId, userId: input.userId } },
      select: { userId: true },
    }))
}

export const isOrganizationManager = (role: ExecutorHumanAccess['organizationRole']): boolean =>
  isAdminRole(role)

export const resolveExecutorHumanAccess = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  executor: ExecutorAccessRow,
  verifiedEntitlements?: LiveEntitlements,
): Promise<ExecutorHumanAccess> => {
  // OrganizationMember remains a valid authority only for a genuinely
  // unbound local install. Bound tenants are answered by a fresh /org/me read;
  // no local role or activation projection can overrule that answer.
  const entitlements = verifiedEntitlements ?? await resolveExecutorActorEntitlements(prisma, { organizationId, userId })
  const [localMembership, privateAssignment, projectMembership] = await Promise.all([
    entitlements.kind === 'local'
      ? prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        select: { deactivatedAt: true, role: true },
      })
      : null,
    executor.scopeKind === 'private'
      ? prisma.executorPrivateAssignment.findFirst({
          where: {
            executorId: executor.id,
            principalKind: 'user',
            userId,
          },
          select: { role: true },
        })
      : null,
    executor.scopeKind === 'project' && executor.projectId
      ? prisma.projectMember.findUnique({
          where: { projectId_userId: { projectId: executor.projectId, userId } },
          select: { role: true },
        })
      : null,
  ])
  const shared = await resolveExecutorSharedAccess(prisma, executor.id, userId)
  const organizationRole = entitlements.kind === 'uoa'
    ? entitlements.organizationRole
    : entitlements.kind === 'local' && localMembership && !localMembership.deactivatedAt
      ? localMembership.role
      : null
  return {
    organizationRole,
    privateAssignment: shared.admin ? 'admin' : privateAssignment?.role ?? (shared.use ? 'use' : 'none'),
    projectRole: projectMembership?.role ?? null,
  }
}

export const canViewExecutor = (
  executor: ExecutorAccessRow,
  access: ExecutorHumanAccess,
): boolean => {
  if (!access.organizationRole) return false
  if (access.privateAssignment !== 'none') return true
  switch (executor.scopeKind) {
    case 'private':
      return false
    case 'project':
      return isOrganizationManager(access.organizationRole) || access.projectRole !== null
    case 'organization':
      return true
  }
}

export const canManageExecutor = (
  executor: ExecutorAccessRow,
  access: ExecutorHumanAccess,
): boolean => {
  if (!access.organizationRole) return false
  if (access.privateAssignment === 'admin') return true
  switch (executor.scopeKind) {
    case 'private':
      return false
    case 'project':
      return isOrganizationManager(access.organizationRole)
        || access.projectRole === 'owner'
        || access.projectRole === 'admin'
    case 'organization':
      return isOrganizationManager(access.organizationRole)
  }
}
