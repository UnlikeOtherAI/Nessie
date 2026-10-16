import { resolveExecutorSharedAccess } from './executor-shared-access.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import {
  hasLiveTeamEntitlement, prepareUoaEntitlementRead, resolveLiveEntitlements,
  type LiveEntitlements, type PreparedUoaEntitlementRead,
} from '@nessie/runtime'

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

declare const executorAuthorizationReadBrand: unique symbol
export type ExecutorAuthorizationRead = { readonly [executorAuthorizationReadBrand]: true } | null
type ExecutorAuthorizationReadRecord = {
  allowStoredIdentity: boolean
  preparedUoaRead: PreparedUoaEntitlementRead
}
const executorAuthorizationReads = new WeakMap<object, ExecutorAuthorizationReadRecord>()

const retainExecutorAuthorizationRead = (
  preparedUoaRead: PreparedUoaEntitlementRead | null,
  allowStoredIdentity: boolean,
): ExecutorAuthorizationRead => {
  if (!preparedUoaRead) return null
  const receipt = Object.freeze(Object.create(null)) as ExecutorAuthorizationRead
  if (receipt) executorAuthorizationReads.set(receipt, { allowStoredIdentity, preparedUoaRead })
  return receipt
}

const executorAuthorizationReadRecord = (
  read: ExecutorAuthorizationRead,
): ExecutorAuthorizationReadRecord | null => {
  if (!read) return null
  const record = executorAuthorizationReads.get(read)
  if (!record) throw new Error('INVALID_EXECUTOR_AUTHORIZATION_READ')
  return record
}
export type ExecutorAuthorizationContext = {
  authorizationRead: ExecutorAuthorizationRead
  uoaIdentity?: AuthorizedActionContext['actionContext']['uoaIdentity']
}

export type ExecutorAuthorizationSubject = {
  organizationId: string
  userId: string
  uoaIdentity?: AuthorizedActionContext['actionContext']['uoaIdentity']
}

export const prepareExecutorAuthorizationReadForSubject = async (
  prisma: PrismaClient,
  subject: ExecutorAuthorizationSubject,
  allowStoredIdentity = false,
): Promise<ExecutorAuthorizationRead> => retainExecutorAuthorizationRead(
  await prepareUoaEntitlementRead(prisma, {
    ...subject,
    ...(allowStoredIdentity ? { allowStoredIdentity: true } : {}),
  }),
  allowStoredIdentity,
)

/** Call before a transaction/lock, then pass only this opaque receipt to its authorization checks. */
export const prepareExecutorAuthorizationRead = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<ExecutorAuthorizationRead> => {
  const userId = requireHumanActor(actorContext)
  if (!userId) return null
  return prepareExecutorAuthorizationReadForSubject(prisma, {
    organizationId: actorContext.tenant.organizationId,
    uoaIdentity: actorContext.actionContext.uoaIdentity,
    userId,
  })
}

/** Explicit server-owned background mode, for an already-attributed human run. */
export const prepareStoredExecutorAuthorizationRead = async (
  prisma: PrismaClient,
  subject: Pick<ExecutorAuthorizationSubject, 'organizationId' | 'userId'>,
): Promise<ExecutorAuthorizationRead> => prepareExecutorAuthorizationReadForSubject(prisma, subject, true)

export const resolveExecutorActorEntitlements = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; userId: string; uoaIdentity?: AuthorizedActionContext['actionContext']['uoaIdentity'] },
  preparedRead?: ExecutorAuthorizationRead,
): Promise<LiveEntitlements> => resolveLiveEntitlements(prisma, {
  organizationId: input.organizationId,
  uoaIdentity: input.uoaIdentity,
  userId: input.userId,
  ...(executorAuthorizationReadRecord(preparedRead ?? null)?.allowStoredIdentity
    ? { allowStoredIdentity: true }
    : {}),
}, preparedRead !== undefined
  ? { preparedUoaRead: executorAuthorizationReadRecord(preparedRead)?.preparedUoaRead ?? null }
  : {})

export const executorHasLiveTeamEntitlement = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; userId: string;
    uoaIdentity?: AuthorizedActionContext['actionContext']['uoaIdentity'] },
  preparedRead?: ExecutorAuthorizationRead,
): Promise<boolean> => {
  const prepared = executorAuthorizationReadRecord(preparedRead ?? null)
  if (!input.uoaIdentity && !prepared?.allowStoredIdentity) {
    const organization = await prisma.organization.findUnique({
      where: { id: input.organizationId }, select: { externalOrgId: true },
    })
    if (organization?.externalOrgId) return false
  }
  return hasLiveTeamEntitlement(prisma, input, preparedRead !== undefined
    ? { preparedUoaRead: prepared?.preparedUoaRead ?? null }
    : {})
}

export const isOrganizationManager = (role: ExecutorHumanAccess['organizationRole']): boolean =>
  isAdminRole(role)

export const resolveExecutorHumanAccess = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  executor: ExecutorAccessRow,
  preparedRead?: ExecutorAuthorizationRead,
  uoaIdentity?: AuthorizedActionContext['actionContext']['uoaIdentity'],
): Promise<ExecutorHumanAccess> => {
  // OrganizationMember remains a valid authority only for a genuinely
  // unbound local install. Bound tenants are answered by a fresh /org/me read;
  // no local role or activation projection can overrule that answer.
  const isTransaction = !('$transaction' in prisma)
  const entitlements = await resolveExecutorActorEntitlements(
    prisma,
    { organizationId, userId, uoaIdentity },
    preparedRead !== undefined ? preparedRead : isTransaction ? null : undefined,
  )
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
