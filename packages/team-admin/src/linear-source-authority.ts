import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { resolveLiveEntitlementDecision, UoaEntitlementAuthorizationError,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { isAdminRole, parseLinearBoardConfig, type UoaSessionIdentity } from '@nessie/schemas'
import { canModifyProject } from './resource-authority.js'
import type { ProjectViewer } from './project-structure.js'
import { readLinearSourceTeamUsers } from './linear-source-people.js'

/** A source's saved owner is its delegated actor; no task placement creates that delegation. */
export const readLinearSourceAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient, sourceId: string,
  input: { uoaIdentity?: UoaSessionIdentity; userId?: string; liveUserIds?: Set<string> } = {},
  deps: ResolveLiveEntitlementsDeps = {},
) => {
  const source = await prisma.boardSource.findUnique({ where: { id: sourceId }, include: {
    connection: { select: { ownerUserId: true, externalTenantId: true } },
  } })
  if (!source || source.provider !== 'linear') throw new Error('SOURCE_NOT_FOUND')
  const userId = source.connection.ownerUserId
  if (input.userId && input.userId !== userId) throw new Error('CONNECTION_NOT_OWNED')
  const teamId = await projectOwningTeamId(prisma, source.projectId)
  if (!teamId) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  const standing = async () => {
    const decision = await resolveLiveEntitlementDecision(prisma, { organizationId: source.organizationId,
      userId, ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : { allowStoredIdentity: true }) }, deps)
    if (decision.status === 'unavailable') throw new UoaEntitlementAuthorizationError('unavailable')
    if (decision.status === 'denied') return null
    const live = decision.entitlements
    if (live.kind === 'uoa') {
      return live.teamIds.includes(teamId) ? { isOrganizationAdmin: isAdminRole(live.organizationRole) } : null
    }
    // An unbound install is its own identity authority. A bound UOA failure never reaches this arm.
    const member = await prisma.organizationMember.findUnique({ where: {
      organizationId_userId: { organizationId: source.organizationId, userId },
    }, select: { role: true } })
    const joined = await prisma.teamMember.count({ where: { teamId, userId } })
    return member && joined ? { isOrganizationAdmin: isAdminRole(member.role) } : null
  }
  const owner = await standing()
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
    teamId, userId, ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}) })
  liveUserIds.add(userId) // The owner already passed exact-team live entitlement, including its UOA admin arm.
  return { viewer, liveUserIds }
}
