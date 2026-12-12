import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { prepareBoardSourceAuthority, isPreparedBoardSourceAuthority, type BoardSourceAuthorityDeps,
  type PreparedBoardSourceAuthority } from './board-source-authority.js'
import { isAdminRole, parseLinearBoardConfig, type UoaSessionIdentity } from '@nessie/schemas'
import { canModifyProject } from './resource-authority.js'
import type { ProjectViewer } from './project-structure.js'
import { readLinearSourceTeamUsers } from './linear-source-people.js'

/** A source's saved owner is its delegated actor; no task placement creates that delegation. */
export const readLinearSourceAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient, sourceId: string,
  input: { uoaIdentity?: UoaSessionIdentity; userId?: string; liveUserIds?: Set<string>;
    originalAuthority?: PreparedBoardSourceAuthority | null } = {},
  deps: BoardSourceAuthorityDeps = {},
): Promise<{ viewer: ProjectViewer; liveUserIds: Set<string>;
  originalAuthority: PreparedBoardSourceAuthority | null }> => {
  const source = await prisma.boardSource.findUnique({ where: { id: sourceId }, include: {
    connection: { select: { ownerUserId: true, externalTenantId: true } },
  } })
  if (!source || source.provider !== 'linear') throw new Error('SOURCE_NOT_FOUND')
  const userId = source.connection.ownerUserId
  if (input.userId && input.userId !== userId) throw new Error('CONNECTION_NOT_OWNED')
  const teamId = await projectOwningTeamId(prisma, source.projectId)
  if (!teamId) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: source.organizationId },
    select: { externalOrgId: true } })
  let originalAuthority = input.originalAuthority ?? null
  let owner: { isOrganizationAdmin: boolean } | null = null
  if (organization.externalOrgId) {
    if (!originalAuthority) {
      if (!('$transaction' in prisma)) throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
      originalAuthority = await prepareBoardSourceAuthority(prisma as PrismaClient, source.connectionId,
        { ...deps, projectId: source.projectId })
    }
    if (!isPreparedBoardSourceAuthority(originalAuthority)
      || originalAuthority.connection.id !== source.connectionId
      || originalAuthority.epoch.organizationId !== source.organizationId
      || originalAuthority.epoch.teamId !== teamId || originalAuthority.epoch.ownerUserId !== userId) {
      throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
    }
    const decision = '$transaction' in prisma
      ? await (prisma as PrismaClient).$transaction(tx => originalAuthority!.consume(tx))
      : await originalAuthority.consume(prisma as Prisma.TransactionClient)
    if (decision.entitlements.kind !== 'uoa') throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
    owner = { isOrganizationAdmin: isAdminRole(decision.entitlements.organizationRole) }
  } else {
    const member = await prisma.organizationMember.findUnique({ where: {
      organizationId_userId: { organizationId: source.organizationId, userId },
    }, select: { role: true, deactivatedAt: true } })
    const joined = await prisma.teamMember.count({ where: { teamId, userId } })
    if (member && !member.deactivatedAt && joined) owner = { isOrganizationAdmin: isAdminRole(member.role) }
  }
  if (!owner) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  const viewer: ProjectViewer = { ...owner, userId, teamId, organizationId: source.organizationId }
  const config = parseLinearBoardConfig(source.linearBoardConfig)
  const aggregate = config ? await prisma.board.findUnique({ where: { id: config.aggregateBoardId },
    select: { projectId: true } }) : null
  const projects = [source.projectId, ...(config ? [config.fallback.projectId,
    ...config.projectRoutes.map(row => row.projectId), ...(aggregate ? [aggregate.projectId] : [])] : [])]
  for (const projectId of [...new Set(projects)]) {
    if (!await canModifyProject(prisma, viewer, projectId)) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  }
  const liveUserIds = input.liveUserIds ? new Set(input.liveUserIds)
    : await readLinearSourceTeamUsers(prisma as PrismaClient, { organizationId: source.organizationId,
    teamId, userId, ...(originalAuthority ? { uoaIdentity: originalAuthority.actorContext.actionContext.uoaIdentity }
      : input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}) },
    { assuranceResolver: originalAuthority?.humanAuthority.assuranceResolver })
  if (originalAuthority) {
    if ('$transaction' in prisma) await (prisma as PrismaClient).$transaction(tx => originalAuthority!.consume(tx))
    else await originalAuthority.consume(prisma as Prisma.TransactionClient)
  }
  liveUserIds.add(userId) // The owner already passed exact-team live entitlement, including its UOA admin arm.
  return { viewer, liveUserIds, originalAuthority }
}
