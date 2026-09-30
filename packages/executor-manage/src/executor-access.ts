import { resolveExecutorSharedAccess } from './executor-shared-access.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { requireAdmittedTeamScope } from '@nessie/db'
import { currentTeamAuthority } from '@nessie/runtime'

export type ExecutorHumanAccess = {
  organizationRole: 'owner' | 'admin' | 'member' | 'viewer' | null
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

export const isOrganizationManager = (role: ExecutorHumanAccess['organizationRole']): boolean =>
  isAdminRole(role)

export const resolveExecutorHumanAccess = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  executor: ExecutorAccessRow,
): Promise<ExecutorHumanAccess> => {
  const scope = requireAdmittedTeamScope()
  const authority = currentTeamAuthority()
  if (scope.organizationId !== organizationId || scope.principalKind !== 'user' || scope.principalId !== userId
    || !authority || authority.scope.teamId !== scope.teamId) {
    return { organizationRole: null, privateAssignment: 'none', projectRole: null }
  }
  const [privateAssignment, projectMembership] = await Promise.all([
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
  return {
    organizationRole: ['owner', 'admin', 'member', 'viewer'].includes(authority.organizationRole ?? '')
      ? authority.organizationRole as ExecutorHumanAccess['organizationRole'] : null,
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
