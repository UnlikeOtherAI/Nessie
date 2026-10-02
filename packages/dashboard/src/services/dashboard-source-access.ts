/** Source ownership and immutable provenance checks shared by every source reader. */
import type { Prisma } from '@prisma/client'
import { resolveDashboardAccess } from '../access.js'
import { DashboardServiceError, type DashboardContext } from './dashboards.js'

export const selectedDashboardSourceTeam = (context: DashboardContext): string => {
  const teamId = context.membership.selectedTeamId
  if (!teamId || teamId === '00000000-0000-0000-0000-000000000000') {
    throw new DashboardServiceError(403, 'DASHBOARD_TEAM_REQUIRED', 'Select a team to use dashboard sources')
  }
  return teamId
}

export const dashboardSourceWhere = (context: DashboardContext): Prisma.DashboardDataSourceWhereInput => ({
  organizationId: context.actor.organizationId,
  teamId: selectedDashboardSourceTeam(context),
  archivedAt: null,
})

export const canReadDashboardSourceBasis = async (context: DashboardContext, basis: unknown): Promise<boolean> => {
  if (!Array.isArray(basis) || basis.length === 0) return false
  const subjects = await context.membership.subjectsForActor(context.actor)
  for (const scope of basis) {
    if (!scope || typeof scope !== 'object') return false
    const { scopeType, scopeId } = scope as { scopeType?: unknown; scopeId?: unknown }
    if (typeof scopeType !== 'string' || typeof scopeId !== 'string') return false
    if (scopeType === 'organization' && scopeId === context.actor.organizationId) continue
    if (scopeType === 'user' && scopeId === context.actor.userId) continue
    if (scopeType === 'channel') {
      const channel = await context.prisma.channel.findFirst({
        where: { id: scopeId, organizationId: context.actor.organizationId, deletedAt: null },
        select: { dashboardId: true, projectId: true, project: { select: { channelRoot: true } } },
      })
      if (!channel) return false
      if (!channel.project.channelRoot && !await context.membership.isProjectInSelectedTeam(channel.projectId)) {
        return false
      }
      if (channel.dashboardId) {
        const decision = await resolveDashboardAccess({
          ...context, resource: { type: 'dashboard', id: channel.dashboardId }, capability: 'view',
        })
        if (!decision.allowed) return false
        continue
      }
    }
    if (!subjects.some((subject) => subject.type === scopeType && subject.id === scopeId)) return false
    if (scopeType === 'project' && !await context.membership.isProjectInSelectedTeam(scopeId)) return false
    if (scopeType === 'team' && scopeId !== context.membership.selectedTeamId) return false
  }
  return true
}

export const assertDashboardSourceReadable = async (context: DashboardContext, sourceId: string): Promise<void> => {
  const source = await context.prisma.dashboardDataSource.findFirst({
    where: { ...dashboardSourceWhere(context), id: sourceId },
    select: { kind: true, material: { select: { accessBasis: true } } },
  })
  if (!source || (source.kind === 'static'
    && !await canReadDashboardSourceBasis(context, source.material?.accessBasis))) {
    throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
  }
}

/**
 * A source may only feed a dashboard whose audience it already covers.
 *
 * The expected basis used to be chosen from the dashboard's `home` â€” five
 * scope types read from five nullable columns. A dashboard has one home now,
 * so the basis it needs is its project's, or the organisation's, which
 * contains every project.
 */
export const assertDashboardSourcesFitAudience = async (
  context: DashboardContext,
  dashboard: {
    id: string
    organizationId: string
    projectId: string
  },
  sourceIds: string[],
) => {
  const tx = context.prisma
  for (const sourceId of sourceIds) {
    const source = await tx.dashboardDataSource.findFirst({
      where: { ...dashboardSourceWhere(context), id: sourceId },
      select: { kind: true, material: { select: { id: true } } },
    })
    if (!source || (source.kind === 'static' && !source.material)) {
      throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
    }
  }
  const materials = await tx.dashboardSourceMaterial.findMany({
    where: { sourceId: { in: sourceIds }, organizationId: dashboard.organizationId },
    select: { accessBasis: true, sourceId: true },
  })
  const expectedId = dashboard.projectId
  const expectedScopeType = 'project'
  const integratedScopeIds = new Set<string>()
  for (const material of materials) {
    if (!Array.isArray(material.accessBasis)) continue
    for (const scope of material.accessBasis) {
      if (scope && typeof scope === 'object' && 'scopeType' in scope && 'scopeId' in scope
        && scope.scopeType === 'channel' && typeof scope.scopeId === 'string') {
        integratedScopeIds.add(scope.scopeId)
      }
    }
  }
  const integratedChannels = integratedScopeIds.size === 0 ? [] : await tx.channel.findMany({
    where: { id: { in: [...integratedScopeIds] }, dashboardId: dashboard.id, deletedAt: null },
    select: { id: true },
  })
  const sameAudience = new Set(integratedChannels.map((row) => row.id))
  for (const material of materials) {
    const basis = Array.isArray(material.accessBasis) ? material.accessBasis : null
    if (!basis || basis.length === 0) {
      throw new DashboardServiceError(
        409,
        'DASHBOARD_SOURCE_AUDIENCE_MISMATCH',
        `source ${material.sourceId} has no verified audience basis`,
      )
    }
    const fits = basis.every((scope) =>
      scope
      && typeof scope === 'object'
      && 'scopeType' in scope
      && 'scopeId' in scope
      && (((scope as { scopeType?: unknown }).scopeType === expectedScopeType
        && (scope as { scopeId?: unknown }).scopeId === expectedId)
        || ((scope as { scopeType?: unknown }).scopeType === 'organization'
          && (scope as { scopeId?: unknown }).scopeId === dashboard.organizationId)
        || ((scope as { scopeType?: unknown }).scopeType === 'channel'
          && sameAudience.has((scope as { scopeId: string }).scopeId))),
    )
    if (!fits) {
      throw new DashboardServiceError(
        409,
        'DASHBOARD_SOURCE_AUDIENCE_MISMATCH',
        `source ${material.sourceId} cannot be shown to this dashboard audience`,
      )
    }
  }
}

