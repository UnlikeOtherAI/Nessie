import type { Prisma, PrismaClient } from '@prisma/client'
import { agentInTeamWhere, listVisibleAgentIdsForUser, teamContentProjectWhere, type GuestReach } from '@nessie/db'
import type { LiveEntitlements } from '@nessie/runtime'
import type { SpaceViewer, SpaceViewerPrincipal, SpaceViewerTeam } from './access.js'

/** The selected team's projects and agents, for the viewer's own checks. */
const loadViewerTeam = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  teamId: string | null,
): Promise<SpaceViewerTeam | null> => {
  if (!teamId) return null
  const [projects, agents] = await Promise.all([
    prisma.project.findMany({
      where: { organizationId, ...teamContentProjectWhere(teamId) },
      select: { id: true, archivedAt: true },
    }),
    prisma.agent.findMany({
      where: { organizationId, ...agentInTeamWhere(teamId) },
      select: { id: true },
    }),
  ])
  return {
    teamId,
    projectIds: new Set(projects.map((project) => project.id)),
    archivedProjectIds: new Set(projects.filter((project) => project.archivedAt).map((project) => project.id)),
    agentIds: new Set(agents.map((agent) => agent.id)),
  }
}

const deniedUserViewer = (userId: string): SpaceViewer => ({
  team: null,
  baseEntitled: false,
  bypass: false,
  organizationRole: null,
  uoaMembershipVerified: false,
  userId,
  projectIds: new Set(),
  visibleAgentIds: new Set(),
})

const entitlementMatches = (
  entitlement: LiveEntitlements | undefined,
  organizationId: string,
  userId: string,
): entitlement is Exclude<LiveEntitlements, { kind: 'denied' }> =>
  entitlement !== undefined
  && entitlement.kind !== 'denied'
  && entitlement.organizationId === organizationId
  && entitlement.userId === userId

const loadUserViewer = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  teamId: string | null,
  liveEntitlements?: LiveEntitlements,
): Promise<SpaceViewer> => {
  // A user viewer is never inferred from persisted membership. In an UOA
  // tenant the passed proof is `/org/me`; in an unbound tenant it is the
  // current active local membership resolved by the shared runtime seam.
  if (!entitlementMatches(liveEntitlements, organizationId, userId)) {
    return deniedUserViewer(userId)
  }
  const uoa = liveEntitlements.kind === 'uoa'
  // A project that mirrors a UnlikeOtherAI team has that team's members as its
  // members, and no local rows for them (projects.ts refuses to write any).
  // Live membership of the team is membership of its project.
  const mirroredTeamIds = uoa ? liveEntitlements.teamIds.filter((id) => id === teamId) : []
  const [team, memberships, mirrored, visibleAgentIds, localMembership] = await Promise.all([
    loadViewerTeam(prisma, organizationId, teamId),
    prisma.projectMember.findMany({
      select: { projectId: true },
      where: { userId, project: { organizationId } },
    }),
    mirroredTeamIds.length === 0
      ? Promise.resolve([])
      : prisma.team.findMany({
          select: { projectId: true },
          where: { id: { in: mirroredTeamIds }, externalTeamId: { not: null }, project: { organizationId } },
        }),
    listVisibleAgentIdsForUser(prisma, {
      organizationId,
      teamId,
      userId,
      ...(uoa ? { uoaMembershipVerified: true } : {}),
    }),
    uoa
      ? Promise.resolve(null)
      : prisma.organizationMember.findFirst({
          where: { deactivatedAt: null, organizationId, userId },
          select: { role: true },
        }),
  ])
  // The local role comes from the same active-membership authority that
  // produced the local proof; a concurrent deactivation narrows immediately.
  if (!uoa && !localMembership) return deniedUserViewer(userId)
  return {
    team,
    baseEntitled: true,
    bypass: false,
    organizationRole: uoa ? liveEntitlements.organizationRole : localMembership?.role ?? null,
    uoaMembershipVerified: uoa,
    userId,
    projectIds: new Set([...memberships.map((m) => m.projectId), ...mirrored.map((t) => t.projectId)]),
    visibleAgentIds: new Set(visibleAgentIds),
  }
}

const loadAgentViewer = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  agentId: string,
  teamId: string | null,
  baseEntitled: boolean,
): Promise<SpaceViewer> => {
  // One tenant-scoped agent read carries the parent, binding reach, and
  // explicit grants together. Besides avoiding another round trip, this makes
  // a missing/cross-tenant principal fail closed before any access predicate.
  // Its reach is the bindings it has in the team it is working in.
  const [agent, team] = await Promise.all([prisma.agent.findFirst({
    where: { id: agentId, organizationId },
    select: {
      parentAgentId: true,
      bindings: {
        where: {
          channel: {
            organizationId,
            ...(teamId ? { project: { is: teamContentProjectWhere(teamId) } } : { id: { in: [] } }),
          },
        },
        select: {
          channelId: true,
          channel: { select: { teamId: true, projectId: true } },
        },
      },
      knowledgeSpaceMemberships: {
        where: { organizationId },
        select: { spaceId: true },
      },
    },
  }), loadViewerTeam(prisma, organizationId, teamId)])
  if (!agent) throw new Error('Agent viewer not found in organization')

  const channelIds = new Set<string>()
  const teamIds = new Set<string>()
  const projectIds = new Set<string>()
  for (const binding of agent.bindings) {
    channelIds.add(binding.channelId)
    teamIds.add(binding.channel.teamId)
    if (binding.channel.projectId) projectIds.add(binding.channel.projectId)
  }
  return {
    team,
    baseEntitled,
    bypass: false,
    organizationRole: null,
    uoaMembershipVerified: false,
    userId: null,
    projectIds: new Set(),
    visibleAgentIds: new Set(),
    agent: {
      id: agentId,
      parentAgentId: agent.parentAgentId,
      orgBound: agent.bindings.length > 0,
      channelIds,
      teamIds,
      projectIds,
      memberSpaceIds: new Set(agent.knowledgeSpaceMemberships.map((m) => m.spaceId)),
    },
  }
}

/**
 * A project guest's viewer (docs/plans/2026-12-17-project-guests). Their
 * request's admission has asked UnlikeOtherAI about them, and their team is
 * only the projects shared with them: the ordinary space rules decide inside
 * those, and nothing outside them, an agent's documents included, is in it.
 */
export const loadGuestSpaceViewer = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  reach: GuestReach,
): Promise<SpaceViewer> => {
  const projects = await prisma.project.findMany({
    where: { organizationId, ...teamContentProjectWhere(reach) },
    select: { id: true, archivedAt: true },
  })
  const projectIds = new Set(projects.map((project) => project.id))
  return {
    team: {
      teamId: reach.teamId,
      reach,
      projectIds,
      archivedProjectIds: new Set(projects.filter((project) => project.archivedAt).map((project) => project.id)),
      agentIds: new Set(),
    },
    baseEntitled: true,
    bypass: false,
    organizationRole: null,
    uoaMembershipVerified: false,
    userId,
    projectIds: new Set(projectIds),
    visibleAgentIds: new Set(),
  }
}

// Resolves the access facts for one principal, once per request. Service
// actors (workers acting outside any user/agent, migrations, system jobs)
// bypass per-space checks entirely; users and agents are always evaluated
// against `canReadSpace` / `canWriteSpace`.
export const loadSpaceViewer = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  principal: SpaceViewerPrincipal,
  options: {
    // Must be the shared runtime proof resolved for this request/tool.
    liveEntitlements?: LiveEntitlements
    // An agent delegated to a human carries that human's exact proof too.
    effectiveUserId?: string | null
    /**
     * The selected team: `tenant.teamId` on a request, the owning team of the
     * run's channel for an agent. Required, so no caller forgets it; a
     * service principal ignores it.
     */
    teamId: string | null
  },
): Promise<SpaceViewer> => {
  if (principal.actorType === 'service') {
    return {
      team: null,
      baseEntitled: true,
      bypass: true,
      organizationRole: null,
      uoaMembershipVerified: false,
      userId: null,
      projectIds: new Set(),
      visibleAgentIds: new Set(),
    }
  }
  if (principal.actorType === 'user') {
    return loadUserViewer(prisma, organizationId, principal.actorId, options.teamId, options.liveEntitlements)
  }
  const delegatedUserId = options.effectiveUserId
  const baseEntitled = delegatedUserId
    ? entitlementMatches(options.liveEntitlements, organizationId, delegatedUserId)
    : true
  return loadAgentViewer(prisma, organizationId, principal.actorId, options.teamId, baseEntitled)

}
