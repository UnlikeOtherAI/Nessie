/**
 * Membership adapter for the dashboard access resolver.
 *
 * `@nessie/dashboard` deliberately takes these predicates as an injected
 * dependency rather than importing them: the package is consumed by the worker
 * too, and forking channel/project/team membership rules into it would be a
 * second implementation of an authorization decision — the exact defect Rule
 * zero §4 names. This module is the one place they are bound to Prisma.
 *
 * Every predicate reads live rows. An actor's role and memberships are
 * re-resolved per call, never taken from a session claim or a run's
 * enqueue-time snapshot, so revocation takes effect on the next read.
 */

import type { Prisma, PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { canReadKnowledgePageVersion } from '@nessie/knowledge'
import { isUoaDeploymentConfigured, liveEntitlementsMatchReader, resolveDisclosureViewer, resolveLiveEntitlements,
  type DisclosureViewerAuthority, type LiveEntitlements } from '@nessie/runtime'
import { projectOwningTeamId } from '@nessie/team-admin'
import type { DashboardActor, DashboardMembership } from '../index.js'
import { resolveDashboardAccess } from '../access.js'
import { assertDashboardContentReadable } from './dashboard-source-access.js'
import { DashboardServiceError } from './dashboards.js'

type DashboardMembershipOptions = {
  /** Carries the reader's selected team, inside which a source is judged. */
  authority: DisclosureViewerAuthority
}

export const createDashboardMembership = (
  prisma: PrismaClient | Prisma.TransactionClient,
  options: DashboardMembershipOptions,
): DashboardMembership => {
  const membership: DashboardMembership = {
    selectedTeamId: options.authority.teamId,
    forTransaction: (tx) => createDashboardMembership(tx, options),
    isProjectInSelectedTeam: async (projectId) => Boolean(options.authority.teamId)
      && (await prisma.project.count({ where: { id: projectId, deletedAt: null, channelRoot: false } })) > 0
      && await projectOwningTeamId(prisma, projectId) === options.authority.teamId,
    isProjectMember: async (userId, projectId) => {
      const teamId = await projectOwningTeamId(prisma, projectId)
      if (!teamId || teamId !== options.authority.teamId
        || !await membership.isTeamMember(userId, teamId)) return false
      return (await prisma.projectMember.count({ where: { userId, projectId } })) > 0
    },

    isTeamMember: async (userId, teamId) => {
      if (!options.authority.teamId || teamId !== options.authority.teamId) return false
      const team = await prisma.team.findFirst({
        where: { id: teamId }, select: { project: { select: {
          organizationId: true, organization: { select: { externalOrgId: true } },
        } } },
      })
      if (!team) return false
      const organizationId = team.project.organizationId
      if (team.project.organization.externalOrgId) {
        const live = options.authority.liveEntitlements
          && liveEntitlementsMatchReader(options.authority.liveEntitlements, organizationId, userId, teamId)
          ? options.authority.liveEntitlements
          : await resolveLiveEntitlements(prisma, {
            organizationId, userId,
            uoaIdentity: options.authority.uoaIdentity,
            allowStoredIdentity: options.authority.allowStoredUoaIdentity,
          })
        return live.kind === 'uoa' && live.teamIds.includes(teamId)
      }
      if (isUoaDeploymentConfigured()) return false
      const memberCount = await prisma.teamMember.count({ where: { userId, teamId,
        team: { project: { organizationId } } } })
      const currentOrganization = await prisma.organization.findUnique({ where: { id: organizationId },
        select: { externalOrgId: true } })
      if (!currentOrganization || currentOrganization.externalOrgId || isUoaDeploymentConfigured()) return false
      return memberCount > 0
    },

    isChannelMember: async (userId, channelId) => {
      const channel = await prisma.channel.findFirst({
        where: { id: channelId, deletedAt: null },
        select: { dashboardId: true, organizationId: true, projectId: true,
          organization: { select: { externalOrgId: true } } },
      })
      if (!channel || !channel.projectId || !options.authority.teamId) return false
      const team = await prisma.team.count({ where: { id: options.authority.teamId,
        OR: [{ project: { organizationId: channel.organizationId } },
          { projects: { some: { organizationId: channel.organizationId } } }],
      } })
      if (!team) return false
      let entitlements: LiveEntitlements | undefined
      if (channel.organization.externalOrgId) {
        entitlements = options.authority.liveEntitlements
          && liveEntitlementsMatchReader(options.authority.liveEntitlements, channel.organizationId, userId,
            options.authority.teamId)
          ? options.authority.liveEntitlements
          : await resolveLiveEntitlements(prisma, {
            organizationId: channel.organizationId, userId, uoaIdentity: options.authority.uoaIdentity,
            allowStoredIdentity: options.authority.allowStoredUoaIdentity,
          })
        if (entitlements.kind !== 'uoa' || !entitlements.teamIds.includes(options.authority.teamId)) return false
      } else if (isUoaDeploymentConfigured()) {
        return false
      }
      if (channel.dashboardId) {
        const actor = await resolveDashboardActor(prisma, { userId, organizationId: channel.organizationId,
          uoaIdentity: options.authority.uoaIdentity,
          allowStoredUoaIdentity: options.authority.allowStoredUoaIdentity, liveEntitlements: entitlements })
        if (!actor) return false
        if (entitlements?.kind === 'uoa') {
          if (!entitlements.teamIds.includes(options.authority.teamId)) return false
          const role = entitlements.organizationRole
          actor.role = role === 'owner' || role === 'admin' ? role : 'member'
        }
        const decision = await resolveDashboardAccess({
          prisma, actor, membership, resource: { type: 'dashboard', id: channel.dashboardId }, capability: 'view',
        })
        if (!decision.allowed) return false
        const dashboard = await prisma.dashboard.findUniqueOrThrow({ where: { id: channel.dashboardId } })
        try {
          await assertDashboardContentReadable({ prisma, actor, membership }, dashboard)
          return true
        } catch (error) {
          if (!(error instanceof DashboardServiceError)) throw error
          return false
        }
      }
      // A room is in its project's team; a team's channel root (its shared rooms
      // and direct messages) carries its team like any project.
      if (await projectOwningTeamId(prisma, channel.projectId) !== options.authority.teamId) return false
      const memberCount = await prisma.channelMember.count({ where: { userId, channelId } })
      const currentOrganization = await prisma.organization.findUnique({ where: { id: channel.organizationId },
        select: { externalOrgId: true } })
      if (!currentOrganization || currentOrganization.externalOrgId !== channel.organization.externalOrgId) return false
      if (channel.organization.externalOrgId) return memberCount > 0
      return memberCount > 0 && !isUoaDeploymentConfigured()
    },

    /**
     * A message is readable when its container is. Resolved through the channel
     * the thread belongs to, so a widget quoted into a channel the viewer left
     * stops resolving the moment they leave.
     */
    canReadMessage: async (userId, messageId) => {
      const message = await prisma.message.findFirst({
        where: { id: messageId, deletedAt: null },
        select: { thread: { select: { channelId: true } } },
      })
      const channelId = message?.thread?.channelId
      if (!channelId) return false
      return membership.isChannelMember(userId, channelId)
    },

    /**
     * A dashboard placement never widens its source document. The ordinary page
     * home entitlement and the immutable per-version basis both have to hold.
     */
    canReadKnowledgePageVersion: async (userId, versionId) => {
      const version = await prisma.knowledgePageVersion.findFirst({
        where: { id: versionId },
        select: {
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
          page: {
            select: {
              organizationId: true,
              projectId: true,
              deletedAt: true,
              privateToAgentId: true,
            },
          },
        },
      })
      const page = version?.page
      if (!page || page.deletedAt || page.privateToAgentId) return false
      const viewer = await resolveDisclosureViewer(
        prisma,
        page.organizationId,
        userId,
        options.authority,
      )
      return viewer !== null
        && canReadKnowledgePageVersion(version, viewer)
        && (await prisma.projectMember.count({ where: { userId, projectId: page.projectId } })) > 0
    },

    /**
     * The principals a grant may name to reach this actor: the user themselves,
     * the agent when a run is acting, and every audience they currently belong
     * to. Audience grants therefore follow membership without a backfill — being
     * removed from a channel revokes a channel grant on the next read.
     */
    subjectsForActor: async (actor: DashboardActor) => {
      const viewer = await resolveDisclosureViewer(prisma, actor.organizationId, actor.userId, options.authority)
      if (viewer.kind !== 'user') return []
      return [...viewer.scopes.map((scope) => ({ type: scope.scopeType, id: scope.scopeId })),
        ...(actor.agentId ? [{ type: 'agent', id: actor.agentId }] : [])]
    },
  }
  return membership
}

/**
 * Resolves the acting member from the live OrganizationMember row.
 *
 * Returns null for a deactivated membership: a run enqueued while someone was
 * active must not keep acting after they are deactivated, which is the same
 * rule the PA provisioning tools and the scheduled-trigger poller enforce.
 */
export const resolveDashboardActor = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { organizationId: string; userId: string; agentId?: string; uoaIdentity?: UoaSessionIdentity;
    allowStoredUoaIdentity?: boolean; liveEntitlements?: LiveEntitlements },
): Promise<DashboardActor | null> => {
  const organization = await prisma.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return null
  if (organization.externalOrgId) {
    const entitlements = input.liveEntitlements
      && liveEntitlementsMatchReader(input.liveEntitlements, input.organizationId, input.userId)
      ? input.liveEntitlements
      : await resolveLiveEntitlements(prisma, {
        organizationId: input.organizationId, userId: input.userId, uoaIdentity: input.uoaIdentity,
        allowStoredIdentity: input.allowStoredUoaIdentity,
      })
    if (entitlements.kind !== 'uoa') return null
    return { userId: input.userId, organizationId: input.organizationId,
      role: entitlements.organizationRole === 'owner' || entitlements.organizationRole === 'admin'
        ? entitlements.organizationRole : 'member', ...(input.agentId ? { agentId: input.agentId } : {}) }
  }
  if (isUoaDeploymentConfigured()) return null
  const member = await prisma.organizationMember.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      deactivatedAt: null,
    },
    select: { role: true },
  })
  if (!member) return null
  const currentOrganization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!currentOrganization || currentOrganization.externalOrgId || isUoaDeploymentConfigured()) return null

  const role = member.role === 'owner' || member.role === 'admin' ? member.role : 'member'
  return {
    userId: input.userId,
    organizationId: input.organizationId,
    role,
    ...(input.agentId ? { agentId: input.agentId } : {}),
  }
}
