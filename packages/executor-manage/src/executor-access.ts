import { resolveExecutorSharedAccess, resolveExecutorSharedAccessBatch } from './executor-shared-access.js'
import { executorHumanOrganizationRole } from './executor-human-authority.js'
import { executorHumanAssignmentWhere } from './executor-private-assignment-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'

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
  actorContext?: AuthorizedActionContext,
): Promise<ExecutorHumanAccess> => {
  const role = await executorHumanOrganizationRole(prisma, organizationId, userId, actorContext,
    executor.scopeKind === 'organization')
  if (!role) return { organizationRole: null, privateAssignment: 'none', projectRole: null }
  const [privateAssignment, projectMembership] = await Promise.all([
    executor.scopeKind === 'private'
      ? prisma.executorPrivateAssignment.findFirst({
          where: { executorId: executor.id, ...executorHumanAssignmentWhere(userId, actorContext) },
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
  const shared = await resolveExecutorSharedAccess(prisma, executor.id, userId, undefined, actorContext)
  return {
    organizationRole: role,
    privateAssignment: shared.admin ? 'admin' : privateAssignment?.role ?? (shared.use ? 'use' : 'none'),
    projectRole: projectMembership?.role ?? null,
  }
}

export const resolveExecutorHumanAccessBatch = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  executors: readonly ExecutorAccessRow[],
  actorContext?: AuthorizedActionContext,
): Promise<Map<string, ExecutorHumanAccess>> => {
  const result = new Map<string, ExecutorHumanAccess>()
  if (!executors.length) return result
  const hasOrg = executors.some(executor => executor.scopeKind === 'organization')
  const hasNonOrg = executors.some(executor => executor.scopeKind !== 'organization')
  const [regularRole, orgRole] = await Promise.all([
    hasNonOrg ? executorHumanOrganizationRole(prisma, organizationId, userId, actorContext, false) : null,
    hasOrg ? executorHumanOrganizationRole(prisma, organizationId, userId, actorContext, true) : null,
  ])
  const admitted = executors.filter(executor =>
    (executor.scopeKind === 'organization' ? orgRole : regularRole) !== null)
  for (const executor of executors) {
    const role = executor.scopeKind === 'organization' ? orgRole : regularRole
    if (!role) result.set(executor.id, { organizationRole: null, privateAssignment: 'none', projectRole: null })
  }
  if (!admitted.length) return result
  const privateIds = admitted.filter(e => e.scopeKind === 'private').map(e => e.id)
  const projectIds = [...new Set(admitted.flatMap(e =>
    e.scopeKind === 'project' && e.projectId ? [e.projectId] : []))]
  const [privateRows, projectRows, sharedByExecutor] = await Promise.all([
    privateIds.length
      ? prisma.executorPrivateAssignment.findMany({
          where: { executorId: { in: privateIds }, ...executorHumanAssignmentWhere(userId, actorContext) },
          select: { executorId: true, role: true },
        })
      : [],
    projectIds.length
      ? prisma.projectMember.findMany({
          where: { projectId: { in: projectIds }, userId },
          select: { projectId: true, role: true },
        })
      : [],
    resolveExecutorSharedAccessBatch(prisma, admitted.map(e => e.id), userId, undefined, actorContext),
  ])
  const privateRoleByExecutor = new Map<string, 'use' | 'admin'>()
  for (const row of privateRows) {
    const existing = privateRoleByExecutor.get(row.executorId)
    if (existing !== 'admin') privateRoleByExecutor.set(row.executorId, row.role)
  }
  const projectRoleByProject = new Map(projectRows.map(row => [row.projectId, row.role]))
  for (const executor of admitted) {
    const role = executor.scopeKind === 'organization' ? orgRole : regularRole
    const shared = sharedByExecutor.get(executor.id) ?? { use: false, admin: false }
    const privateRole = privateRoleByExecutor.get(executor.id)
    result.set(executor.id, {
      organizationRole: role,
      privateAssignment: shared.admin ? 'admin' : privateRole ?? (shared.use ? 'use' : 'none'),
      projectRole: executor.scopeKind === 'project' && executor.projectId
        ? projectRoleByProject.get(executor.projectId) ?? null : null,
    })
  }
  return result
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
