import type { PrismaClient } from '@prisma/client'
import { isAdminRole, type UoaSessionIdentity } from '@nessie/schemas'
import {
  isUoaDeploymentConfigured,
  resolveLiveEntitlements,
  type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import { isSelectedTeam } from '@nessie/db'
import { channelInTeamWhere, projectInTeamWhere } from '@nessie/team-admin'

/**
 * A person's connector access in one organization: current role and reachable
 * resources, scoped to the selected team. API and worker callers share this
 * authority projection.
 */
export type McpUserAccess = {
  role: 'owner' | 'admin' | 'member' | 'viewer' | null
  teamIds: string[]
  channelIds: string[]
  projectIds: string[]
  /** The explicit data boundary, including for organization administrators. */
  selectedTeamId?: string | null
  /** False when a bound caller supplied no current human authority. */
  organizationAuthorized?: boolean
}

export const mcpRoleFromRoles = (roles: readonly string[] | undefined): McpUserAccess['role'] => {
  if (!roles) return null
  if (roles.includes('owner')) return 'owner'
  if (roles.includes('admin') || roles.includes('lead')) return 'admin'
  if (roles.includes('member')) return 'member'
  return roles.includes('viewer') ? 'viewer' : null
}

/** Organization roles have a separate vocabulary; a team lead is not an admin. */
export const mcpOrganizationRoleFromUoa = (role: string | undefined): McpUserAccess['role'] => {
  switch (role) {
    case 'owner':
    case 'admin':
    case 'member':
    case 'viewer':
      return role
    default:
      return null
  }
}

export const resolveMcpUserAccess = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  selectedTeamId?: string | null,
  uoaIdentity?: UoaSessionIdentity,
  entitlementDeps?: ResolveLiveEntitlementsDeps,
): Promise<McpUserAccess> => {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  const bound = Boolean(organization && organization.externalOrgId !== null)
  const localModeAllowed = !bound && !isUoaDeploymentConfigured()
  const entitlements = bound && uoaIdentity
    ? await resolveLiveEntitlements(prisma, { organizationId, userId, uoaIdentity }, entitlementDeps)
    : null
  // Local mode owns its current membership; a bound organization owns no local role mirror.
  const membership = organization && localModeAllowed ? await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { role: true, deactivatedAt: true },
  }) : null
  const role = bound
    ? entitlements?.kind === 'uoa' ? mcpOrganizationRoleFromUoa(entitlements.organizationRole) : null
    : localModeAllowed && membership && !membership.deactivatedAt ? membership.role : null
  if (!organization || role === null) {
    return { role: null, teamIds: [], projectIds: [], channelIds: [],
      selectedTeamId: selectedTeamId ?? null, organizationAuthorized: false }
  }
  if (bound && isSelectedTeam(selectedTeamId)
    && (entitlements?.kind !== 'uoa' || !entitlements.teamIds.includes(selectedTeamId))) {
    return { role, teamIds: [], projectIds: [], channelIds: [], selectedTeamId,
      organizationAuthorized: false }
  }
  const [teams, channels, projects] = await Promise.all([
    bound ? Promise.resolve([]) : prisma.teamMember.findMany({
      where: { userId, teamId: selectedTeamId || { in: [] },
        team: { project: { organizationId } } },
      select: { teamId: true },
    }),
    prisma.channelMember.findMany({
      where: { userId, channel: { organizationId,
        ...channelInTeamWhere(selectedTeamId || '') } },
      select: { channelId: true },
    }),
    prisma.projectMember.findMany({
      where: { userId, project: { organizationId,
        ...projectInTeamWhere(selectedTeamId || '') } },
      select: { projectId: true },
    }),
  ])
  if (isAdminRole(role) && isSelectedTeam(selectedTeamId)) {
    const [ownedTeams, ownedProjects, ownedChannels] = await Promise.all([
      prisma.team.findMany({
        where: { id: selectedTeamId, project: { organizationId } }, select: { id: true },
      }),
      prisma.project.findMany({
        where: { organizationId, ...projectInTeamWhere(selectedTeamId) }, select: { id: true },
      }),
      prisma.channel.findMany({
        where: { organizationId, ...channelInTeamWhere(selectedTeamId) }, select: { id: true },
      }),
    ])
    return { role, selectedTeamId, organizationAuthorized: true, teamIds: ownedTeams.map((row) => row.id),
      projectIds: ownedProjects.map((row) => row.id), channelIds: ownedChannels.map((row) => row.id) }
  }
  const teamIds = bound
    ? entitlements?.kind === 'uoa' && selectedTeamId && entitlements.teamIds.includes(selectedTeamId)
      ? [selectedTeamId] : []
    : teams.map((team) => team.teamId)
  return {
    role,
    teamIds,
    channelIds: channels.map((channel) => channel.channelId),
    projectIds: projects.map((project) => project.projectId),
    selectedTeamId: selectedTeamId ?? null,
    organizationAuthorized: true,
  }
}

export const canManageInstanceScope = (
  access: Pick<McpUserAccess, 'role'> & Partial<McpUserAccess>,
  userId: string,
  scopeType: string,
  scopeId: string,
): boolean => {
  if (access.organizationAuthorized === false) return false
  if (!canAccessInstanceScope(access, userId, scopeType, scopeId)) return false
  if (isAdminRole(access.role)) return true
  return scopeType === 'user' && scopeId === userId
}

export const canAccessInstanceScope = (
  access: Partial<McpUserAccess>,
  userId: string,
  scopeType: string,
  scopeId: string,
): boolean => {
  if (access.organizationAuthorized === false) return false
  switch (scopeType) {
    case 'user': return scopeId === userId
    case 'organization':
    case 'system': return true
    case 'team': return access.teamIds?.includes(scopeId) ?? false
    case 'project': return access.projectIds?.includes(scopeId) ?? false
    case 'channel': return access.channelIds?.includes(scopeId) ?? false
    default: return false
  }
}
