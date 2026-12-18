import { channelInTeamWhere } from '@nessie/team-admin'
import { currentDashboardActor } from './dashboard-actor.js'
import {
  assertDashboardContentReadable,
  assertDashboardSourcesFitAudience,
  publicProjectInSelectedTeam,
  selectedDashboardSourceTeam,
} from './dashboard-source-access.js'
import { DashboardServiceError, type DashboardContext } from './dashboards.js'

/**
 * A chart or dashboard may be discussed in a room only when the data can
 * reach everyone there. The caller may identify a verified single-user DM.
 */
export const assertDashboardAudienceForChannel = async (
  context: DashboardContext,
  input: { dashboardId: string; channelId: string; allowOwnerPersonalDm?: boolean },
): Promise<void> => {
  const teamId = selectedDashboardSourceTeam(context)
  const actor = await currentDashboardActor(context.prisma, context.actor, teamId)
  const guestMembership = {
    where: { user: { guestSetups: { some: { teamId } } } },
    select: { userId: true },
    take: 1,
  }
  const [dashboard, channel] = await Promise.all([
    context.prisma.dashboard.findFirst({
      where: { id: input.dashboardId, organizationId: actor.organizationId },
      select: { id: true, organizationId: true, projectId: true, presentation: true },
    }),
    context.prisma.channel.findFirst({
      where: { id: input.channelId, organizationId: actor.organizationId, deletedAt: null,
        ...channelInTeamWhere(teamId, actor.userId) },
      select: { projectId: true, members: guestMembership, project: { select: { members: guestMembership } } },
    }),
  ])
  if (!dashboard) throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  if (!channel) throw new DashboardServiceError(409, 'DASHBOARD_SHARE_REQUIRED',
    'this conversation does not already have access to the dashboard')
  if (input.allowOwnerPersonalDm === true) {
    await assertDashboardContentReadable(context, dashboard)
    return
  }
  if (channel.projectId !== dashboard.projectId && !await context.prisma.dashboardGrant.findFirst({
    where: { organizationId: actor.organizationId, resourceType: 'dashboard', resourceId: dashboard.id,
      subjectType: 'channel', subjectId: input.channelId, revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { id: true },
  })) {
    throw new DashboardServiceError(409, 'DASHBOARD_SHARE_REQUIRED',
      'this conversation does not already have access to the dashboard')
  }

  const canUseTeamSources = !actor.guest && channel.members.length === 0 && !channel.project?.members.length
  const channelInSelectedTeam = Boolean(channel.projectId
    && await context.membership.isProjectInSelectedTeam(channel.projectId))
  const scopeFits = (scope: unknown) => {
    if (!scope || typeof scope !== 'object') return false
    const { scopeType, scopeId } = scope as { scopeType?: unknown; scopeId?: unknown }
    if (scopeType === 'channel') return scopeId === input.channelId
    if (scopeType === 'project' && typeof scopeId === 'string') {
      return scopeId === channel.projectId || (canUseTeamSources && publicProjectInSelectedTeam(context, scopeId))
    }
    return canUseTeamSources && (
      (scopeType === 'organization' && scopeId === actor.organizationId)
      || (scopeType === 'team' && scopeId === teamId && channelInSelectedTeam)
    )
  }
  await assertDashboardContentReadable(context, dashboard, async (sourceContext, owner, sourceIds) => {
    const sources = await assertDashboardSourcesFitAudience(sourceContext, owner, sourceIds)
    for (const source of sources) {
      const basis = source.material?.accessBasis
      const fits = source.kind === 'http' ? canUseTeamSources && channelInSelectedTeam
        : Array.isArray(basis) && basis.length > 0 && (await Promise.all(basis.map(scopeFits))).every(Boolean)
      if (!fits) throw new DashboardServiceError(409, 'DASHBOARD_SOURCE_AUDIENCE_MISMATCH',
        'this conversation is not entitled to every source used by the dashboard')
    }
  })
}
