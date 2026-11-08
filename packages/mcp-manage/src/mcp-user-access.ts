import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, McpServerScopeType } from '@nessie/schemas'
import { isAdminRole } from '@nessie/schemas'
import { isSelectedTeam } from '@nessie/db'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { channelInTeamWhere, projectInTeamWhere } from '@nessie/team-admin'

export type McpUserAccess = {
  role: 'owner' | 'admin' | 'member' | 'viewer' | null
  teamIds: string[]
  channelIds: string[]
  projectIds: string[]
  /** The explicit data boundary, even for organisation administrators. */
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

export const resolveMcpUserAccess = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  selectedTeamId?: string | null,
  _liveRole?: McpUserAccess['role'],
  sourceActor?: AuthorizedActionContext,
): Promise<McpUserAccess> => {
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  const bound = Boolean(organization && organization.externalOrgId !== null)
  // Local mode owns its current membership; a bound organisation owns no local role mirror.
  const membership = organization && !bound ? await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { role: true, deactivatedAt: true },
  }) : null
  const principal = organization && !bound ? await prisma.user.findUnique({ where: { id: userId },
    select: { uoaSub: true } }) : null
  let role: McpUserAccess['role'] = principal?.uoaSub === null && membership && !membership.deactivatedAt
    ? membership.role : null
  let canonicalTeams: string[] = []
  if (bound && sourceActor && isSelectedTeam(selectedTeamId)
    && sourceActor.tenant.organizationId === organizationId
    && (sourceActor.tenant.teamId ?? sourceActor.actionContext.teamId) === selectedTeamId
    && (!sourceActor.tenant.teamId || !sourceActor.actionContext.teamId
      || sourceActor.tenant.teamId === sourceActor.actionContext.teamId)
    && (sourceActor.actor.actorType === 'user' ? sourceActor.actor.actorId
      : sourceActor.actionContext.effectiveUserId) === userId) {
    const decision = await consumeActorHumanAuthority(prisma, sourceActor)
    if (decision.status === 'unavailable' || decision.status === 'expired') {
      throw Object.assign(new Error('Your team access is temporarily unavailable.'),
        { statusCode: 503, authorityStatus: 'unavailable' })
    }
    if (decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
      && decision.entitlements.teamIds.includes(selectedTeamId)) {
      role = mcpRoleFromRoles([decision.entitlements.organizationRole])
      canonicalTeams = [selectedTeamId]
    }
  }
  if (!organization || role === null) {
    return { role: null, teamIds: [], projectIds: [], channelIds: [],
      selectedTeamId: selectedTeamId ?? null, organizationAuthorized: false }
  }
  const [teams, channels, projects] = await Promise.all([
    bound ? Promise.resolve(canonicalTeams.map(teamId => ({ teamId }))) : prisma.teamMember.findMany({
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
  return {
    role,
    teamIds: teams.map((t) => t.teamId),
    channelIds: channels.map((c) => c.channelId),
    projectIds: projects.map((p) => p.projectId),
    selectedTeamId: selectedTeamId ?? null,
    organizationAuthorized: true,
  }
}

/**
 * Owners and admins manage reachable connector scopes inside the selected team.
 * Other members manage their own user scope.
 */
export const canManageInstanceScope = (
  access: Pick<McpUserAccess, 'role'> & Partial<McpUserAccess>,
  userId: string,
  scopeType: McpServerScopeType | string,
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

/**
 * A reachable OAuth instance can mint a credential only for the caller's own
 * identity. Credential management remains separately scope-gated.
 */
export const canStartOAuthForInstance = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  instance: { scopeType: string; scopeId: string },
  selectedTeamId: string,
  liveRole?: McpUserAccess['role'],
  sourceActor?: AuthorizedActionContext,
): Promise<boolean> => {
  const access = await resolveMcpUserAccess(prisma, organizationId, userId, selectedTeamId, liveRole, sourceActor)
  return canAccessInstanceScope(access, userId, instance.scopeType, instance.scopeId)
}
