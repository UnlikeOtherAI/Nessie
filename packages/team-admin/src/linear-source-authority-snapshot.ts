import type { Prisma, PrismaClient } from '@prisma/client'
import { prepareUoaEntitlementRead, UoaEntitlementAuthorizationError,
  type PreparedUoaEntitlementRead } from '@nessie/runtime'
import { readLinearSourceTeamUsers } from './linear-source-people.js'
import { projectOwningTeamId } from '@nessie/db'
import { isAdminRole, parseLinearBoardConfig } from '@nessie/schemas'
import { readLinearSourceAuthority } from './linear-source-authority.js'
import { canModifyProject } from './resource-authority.js'

const include = { connection: { select: { ownerUserId: true } } } as const
type Source = Prisma.BoardSourceGetPayload<{ include: typeof include }>
const accountSelect = { activeOrgId: true, activeTeamId: true,
  uoaSub: true, uoaTokenVersion: true, status: true } as const
const sourcePin = (source: Omit<Source, 'connection'>) => JSON.stringify({ id: source.id,
  organizationId: source.organizationId, projectId: source.projectId, boardId: source.boardId,
  connectionId: source.connectionId, provider: source.provider, containerKey: source.containerKey,
  container: source.container, config: source.linearBoardConfig, mapping: source.stateMapping,
  fields: source.fieldMappings, writeMode: source.writeMode, healthState: source.healthState })

export type LinearSourceAuthoritySnapshot = Awaited<ReturnType<typeof readLinearSourceAuthority>> & {
  sourceId: string; pin: string; checkedAt: number; externalOrgId: string | null; accountPin: string
  preparedUoaRead: PreparedUoaEntitlementRead | null
}

/** Only roster presentation IDs are reused, in one operation for at most one second.
 * Owner entitlement is requested fresh on every read. Neither cache nor local pins grant UOA standing. */
export const createLinearSourceAuthorityReader = (prisma: PrismaClient, sourceId: string, allowUnmanaged = false) => {
  let roster: { key: string; at: number; users: Set<string> } | undefined
  return async (): Promise<LinearSourceAuthoritySnapshot | null> => {
    const before = await prisma.boardSource.findUnique({ where: { id: sourceId }, include })
    if (!before || !allowUnmanaged && !parseLinearBoardConfig(before.linearBoardConfig)) return null
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: before.organizationId },
      select: { externalOrgId: true } })
    const account = organization.externalOrgId ? await prisma.productAccountLink.findUnique({ where: {
      organizationId_userId_productSlug: { organizationId: before.organizationId,
        userId: before.connection.ownerUserId, productSlug: 'nessie' },
    }, select: accountSelect }) : null
    const key = `${sourcePin(before)}:${before.connection.ownerUserId}:${JSON.stringify(account)}`
    // Roster transport finishes before the fresh owner read starts its one-second lock budget.
    if (!roster || roster.key !== key || Date.now() - roster.at >= 1_000) {
      await readLinearSourceAuthority(prisma, sourceId, { liveUserIds: new Set() })
      const teamId = await projectOwningTeamId(prisma, before.projectId)
      if (!teamId) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
      roster = { key, at: Date.now(), users: await readLinearSourceTeamUsers(prisma, {
        organizationId: before.organizationId, userId: before.connection.ownerUserId, teamId }) }
      roster.at = Date.now()
    }
    const preparedUoaRead = await prepareUoaEntitlementRead(prisma, { organizationId: before.organizationId,
      userId: before.connection.ownerUserId, allowStoredIdentity: true }).catch(cause => {
      if (cause instanceof UoaEntitlementAuthorizationError && cause.kind === 'denied') {
        throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
      }
      throw cause
    })
    const authority = await readLinearSourceAuthority(prisma, sourceId,
      { liveUserIds: roster.users }, { preparedUoaRead })
    const after = await prisma.boardSource.findUniqueOrThrow({ where: { id: sourceId }, include })
    if (sourcePin(after) !== sourcePin(before) || after.connection.ownerUserId !== authority.viewer.userId) {
      throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
    }
    return { ...authority, preparedUoaRead, sourceId, pin: sourcePin(after), checkedAt: Date.now(),
      externalOrgId: organization.externalOrgId, accountPin: JSON.stringify(account) }
  }
}

/** Local authority/route pins are re-read under canonical locks after fresh UOA standing,
 * never replaced with copied profiles/roles or a local-membership fallback for a bound org. */
export const assertLinearSourceAuthoritySnapshot = async (
  tx: Prisma.TransactionClient, source: Omit<Source, 'connection'>, snapshot: LinearSourceAuthoritySnapshot,
): Promise<void> => {
  if (snapshot.sourceId !== source.id || snapshot.pin !== sourcePin(source)
    || Date.now() - snapshot.checkedAt > 1_000) throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
  const live = await readLinearSourceAuthority(tx, source.id, { liveUserIds: snapshot.liveUserIds },
    { preparedUoaRead: snapshot.preparedUoaRead })
  if (live.viewer.userId !== snapshot.viewer.userId || live.viewer.teamId !== snapshot.viewer.teamId
    || live.viewer.isOrganizationAdmin !== snapshot.viewer.isOrganizationAdmin) {
    throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  }
  const owner = await tx.boardSourceConnection.findUnique({ where: { id: source.connectionId },
    select: { ownerUserId: true } })
  const org = await tx.organization.findUnique({ where: { id: source.organizationId },
    select: { externalOrgId: true } })
  if (!owner || owner.ownerUserId !== snapshot.viewer.userId || !org || org.externalOrgId !== snapshot.externalOrgId
    || await projectOwningTeamId(tx, source.projectId) !== snapshot.viewer.teamId) {
    throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  }
  if (org.externalOrgId) {
    const account = await tx.productAccountLink.findUnique({ where: { organizationId_userId_productSlug: {
      organizationId: source.organizationId, userId: snapshot.viewer.userId, productSlug: 'nessie',
    } }, select: accountSelect })
    if (JSON.stringify(account) !== snapshot.accountPin) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  } else {
    const member = await tx.organizationMember.findUnique({ where: { organizationId_userId: {
      organizationId: source.organizationId, userId: snapshot.viewer.userId,
    } }, select: { role: true, deactivatedAt: true } })
    if (!member || member.deactivatedAt || isAdminRole(member.role) !== snapshot.viewer.isOrganizationAdmin
      || !await tx.teamMember.count({ where: { teamId: snapshot.viewer.teamId!, userId: snapshot.viewer.userId } })) {
      throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
    }
    const users = await tx.teamMember.findMany({ where: { teamId: snapshot.viewer.teamId!,
      userId: { in: [...snapshot.liveUserIds] }, user: { organizationMembers: { some: {
        organizationId: source.organizationId, deactivatedAt: null } } } }, select: { userId: true } })
    const current = new Set(users.map(row => row.userId))
    for (const id of snapshot.liveUserIds) if (!current.has(id)) snapshot.liveUserIds.delete(id)
  }
  const config = parseLinearBoardConfig(source.linearBoardConfig)
  const aggregate = config && await tx.board.findUnique({ where: { id: config.aggregateBoardId },
    select: { projectId: true } })
  const projects = [source.projectId, ...(config ? [config.fallback.projectId,
    ...config.projectRoutes.map(row => row.projectId), ...(aggregate ? [aggregate.projectId] : [])] : [])]
  for (const id of new Set(projects)) {
    if (await projectOwningTeamId(tx, id) !== snapshot.viewer.teamId
      || !await canModifyProject(tx, snapshot.viewer, id)) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  }
}
