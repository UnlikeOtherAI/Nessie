import type { PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { isAdminRole, parseLinearBoardConfig, type UoaSessionIdentity } from '@nessie/schemas'
import { canModifyProject } from './resource-authority.js'
import type { ProjectViewer } from './project-structure.js'

/** A source's saved owner is its delegated actor; no task placement creates that delegation. */
export const readLinearSourceAuthority = async (
  prisma: PrismaClient, sourceId: string,
  input: { uoaIdentity?: UoaSessionIdentity; userId?: string } = {},
) => {
  const source = await prisma.boardSource.findUnique({ where: { id: sourceId }, include: {
    connection: { select: { ownerUserId: true, externalTenantId: true } },
  } })
  if (!source || source.provider !== 'linear') throw new Error('SOURCE_NOT_FOUND')
  const userId = source.connection.ownerUserId
  if (input.userId && input.userId !== userId) throw new Error('CONNECTION_NOT_OWNED')
  const teamId = await projectOwningTeamId(prisma, source.projectId)
  if (!teamId) throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  const standing = async (personId: string, owner: boolean) => {
    const decision = await resolveLiveEntitlementDecision(prisma, { organizationId: source.organizationId,
      userId: personId, ...(owner && input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : { allowStoredIdentity: true }) })
    if (decision.status === 'unavailable') throw new Error('UOA_AUTHORIZATION_UNAVAILABLE')
    if (decision.status === 'denied') return null
    const live = decision.entitlements
    if (live.kind === 'uoa') return live.teamIds.includes(teamId) ? { isOrganizationAdmin: isAdminRole(live.organizationRole) }
      : null
    // An unbound install is its own identity authority. A bound UOA failure never reaches this arm.
    const member = await prisma.organizationMember.findUnique({ where: {
      organizationId_userId: { organizationId: source.organizationId, userId: personId },
    }, select: { role: true } })
    const joined = await prisma.teamMember.count({ where: { teamId, userId: personId } })
    return member && joined ? { isOrganizationAdmin: isAdminRole(member.role) } : null
  }
  const owner = await standing(userId, true)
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
  const identities = await prisma.boardSourceIdentityLink.findMany({ where: {
    organizationId: source.organizationId, provider: 'linear', externalTenantKey: source.connection.externalTenantId,
    userId: { not: null },
  }, select: { userId: true } })
  const liveUserIds = new Set([userId])
  for (const personId of new Set(identities.flatMap(row => row.userId ? [row.userId] : []))) {
    if (personId !== userId && await standing(personId, false)) liveUserIds.add(personId)
  }
  return { viewer, liveUserIds }
}
