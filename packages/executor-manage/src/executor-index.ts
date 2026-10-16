import { Prisma, type PrismaClient } from '@prisma/client'
import { buildPage, decodeKeysetCursor, resolvePageLimit, type PaginationParams,
  type AuthorizedActionContext } from '@nessie/schemas'
import { executorSharingVisibility } from './executor-shared-access.js'
import { recordFromRow } from './executor-inventory-record.js'
import { executorViewerAccess, executorViewerAccessInclude } from './executor-viewer-access.js'
import { isOrganizationManager, requireHumanActor } from './executor-access.js'
import { expireStaleExecutorHeartbeats } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'
import { executorHasLiveTeamEntitlement, prepareExecutorAuthorizationRead,
  resolveExecutorActorEntitlements } from './executor-access.js'

const readExecutors = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  now = new Date(),
  query?: PaginationParams & { ownership?: 'mine' | 'shared' },
) => {
  const userId = requireHumanActor(actorContext)
  if (!userId) return { rows: [], total: 0, userId: undefined }
  const organizationId = actorContext.tenant.organizationId
  const authorizationRead = await prepareExecutorAuthorizationRead(prisma, actorContext)
  const entitlements = await resolveExecutorActorEntitlements(prisma, {
    organizationId, uoaIdentity: actorContext.actionContext.uoaIdentity, userId,
  }, authorizationRead)
  if (entitlements.kind === 'denied' || (actorContext.tenant.teamId
    && !await executorHasLiveTeamEntitlement(prisma, {
      organizationId, teamId: actorContext.tenant.teamId, userId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
    }, authorizationRead))) {
    return { rows: [], total: 0, userId }
  }
  const [localMembership, projectMemberships] = await Promise.all([
    entitlements.kind === 'local' ? prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { deactivatedAt: true, role: true },
    }) : null,
    prisma.projectMember.findMany({
      where: { userId, project: { organizationId } },
      select: { projectId: true },
    }),
  ])
  const organizationRole = entitlements.kind === 'uoa'
    ? entitlements.organizationRole
    : localMembership && !localMembership.deactivatedAt ? localMembership.role : null
  if (!organizationRole) return { rows: [], total: 0, userId }
  await expireStaleExecutorHeartbeats(prisma, { organizationId }, now)
  const visibleSharedScope = isOrganizationManager(organizationRole)
  const projectIds = projectMemberships.map((entry) => entry.projectId)
  const teamScope = await executorInSelectedTeamWhere(prisma, actorContext.tenant)
  const where: Prisma.ExecutorWhereInput = {
      organizationId,
      AND: [teamScope],
      removedAt: null,
      OR: [
        executorSharingVisibility(userId),
        { scopeKind: 'organization' },
        ...(visibleSharedScope ? [{ scopeKind: 'project' as const }] : []),
        ...(projectIds.length > 0 ? [{ scopeKind: 'project' as const, projectId: { in: projectIds } }] : []),
        {
          scopeKind: 'private',
          privateAssignments: {
            some: { principalKind: 'user', userId },
          },
        },
      ],
    }
  if (query?.ownership) where.AND = [teamScope,
    query.ownership === 'mine' ? { pairingOwnerUserId: userId } : { pairingOwnerUserId: { not: userId } }]
  const cursor = decodeKeysetCursor(query?.cursor)
  const backward = query?.direction === 'backward'
  const boundary: Prisma.ExecutorWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const read = prisma.executor.findMany({
    where: query ? { AND: [where, boundary] } : where,
    include: {
      teamAccess: { select: { everyone: true } }, _count: { select: { projectAccess: true } },
      ...executorViewerAccessInclude(userId),
    },
    orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }],
    ...(query ? { take: resolvePageLimit(query.limit) + 1 } : {}),
  })
  if (!query) return { rows: await read, total: 0, userId }
  const [total, rows] = await prisma.$transaction([
    prisma.executor.count({ where }), read,
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  return { rows, total, userId }
}

type ReadRow = Awaited<ReturnType<typeof readExecutors>>['rows'][number]

// A list is always read for one person, so every row says how that person reaches it.
const listRecord = (row: ReadRow, userId: string | undefined) => ({
  ...recordFromRow(row, userId),
  ...(userId ? { viewerAccess: executorViewerAccess(row, userId) } : {}),
})

export const listVisibleExecutors = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, now = new Date(),
) => {
  const result = await readExecutors(prisma, actor, now)
  return result.rows.map((row) => listRecord(row, result.userId))
}

export const listExecutorIndex = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  query: PaginationParams & { ownership?: 'mine' | 'shared' }, now = new Date(),
) => {
  const result = await readExecutors(prisma, actor, now, query)
  const page = buildPage({ rows: result.rows, total: result.total, limit: resolvePageLimit(query.limit),
    direction: query.direction, hasCursor: Boolean(query.cursor) })
  return { meta: page.meta, data: page.data.map((row) => listRecord(row, result.userId)) }
}
