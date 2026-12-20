/** Source ownership and immutable provenance checks shared by every source reader. */
import { currentDashboardActor } from './dashboard-actor.js'
import type { Prisma } from '@prisma/client'
import { DashboardPresentationSchema, WidgetDefinitionSchema } from '@nessie/schemas'
import { channelInTeamWhere, notGuestWhere, projectInTeamWhere } from '@nessie/team-admin'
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
  OR: [{ kind: 'static' }, { team: { is: notGuestWhere(context.actor.userId) } }],
})

export const publicProjectInSelectedTeam = async (context: DashboardContext, projectId: string): Promise<boolean> =>
  await context.membership.isProjectInSelectedTeam(projectId)
  && (await context.prisma.project.count({ where: {
    id: projectId, organizationId: context.actor.organizationId, visibility: 'public', deletedAt: null, channelRoot: false,
    ...projectInTeamWhere(selectedDashboardSourceTeam(context), context.actor.userId),
  } })) > 0

export const canReadDashboardSourceBasis = async (
  context: DashboardContext, basis: unknown, dashboardId?: string,
): Promise<boolean> => {
  const actor = await currentDashboardActor(context.prisma, context.actor, context.membership.selectedTeamId)
  if (!Array.isArray(basis) || basis.length === 0) return false
  const subjects = await context.membership.subjectsForActor(context.actor)
  for (const scope of basis) {
    if (!scope || typeof scope !== 'object') return false
    const { scopeType, scopeId } = scope as { scopeType?: unknown; scopeId?: unknown }
    if (typeof scopeType !== 'string' || typeof scopeId !== 'string') return false
    if (scopeType === 'organization' || scopeType === 'team') {
      if (actor.guest) return false
      if (scopeId === (scopeType === 'team' ? context.membership.selectedTeamId : actor.organizationId)) continue
    }
    if (scopeType === 'user' && scopeId === context.actor.userId) continue
    if (scopeType === 'project' && await publicProjectInSelectedTeam(context, scopeId)) continue
    if (scopeType === 'channel') {
      const channel = await context.prisma.channel.findFirst({
        where: { id: scopeId, organizationId: context.actor.organizationId, deletedAt: null,
          ...channelInTeamWhere(selectedDashboardSourceTeam(context), actor.userId) },
        select: { dashboardId: true },
      })
      if (!channel) return false
      if (channel.dashboardId) {
        if (channel.dashboardId === dashboardId) continue
        if (!await context.membership.isChannelMember(context.actor.userId, scopeId)) return false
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
  await currentDashboardActor(context.prisma, context.actor, context.membership.selectedTeamId)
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
 * The expected basis used to be chosen from the dashboard's `home` — five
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
): Promise<Array<{ id: string; kind: string; material: { id: string; accessBasis: unknown } | null }>> => {
  if (dashboard.organizationId !== context.actor.organizationId
    || !await context.membership.isProjectInSelectedTeam(dashboard.projectId)) {
    throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  }
  const uniqueSourceIds = [...new Set(sourceIds)]
  if (uniqueSourceIds.length === 0) return []
  const tx = context.prisma
  const actor = await currentDashboardActor(tx, context.actor, context.membership.selectedTeamId)
  if (actor.guest && !await context.membership.isProjectMember(actor.userId, dashboard.projectId)) {
    throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  }
  const sources = await tx.dashboardDataSource.findMany({
    where: { ...dashboardSourceWhere(context), id: { in: uniqueSourceIds } },
    select: { id: true, kind: true, material: { select: { id: true, accessBasis: true } } },
  })
  if (sources.length !== uniqueSourceIds.length || sources.some((source) => source.kind === 'static' && !source.material)) {
    throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
  }
  const materials = sources.flatMap((source) =>
    source.material ? [{ sourceId: source.id, accessBasis: source.material.accessBasis }] : [],
  )
  const expectedId = dashboard.projectId
  const expectedScopeType = 'project'
  const integratedScopeIds = new Set<string>()
  const candidatePublicProjectIds = new Set<string>()
  for (const material of materials) {
    if (!Array.isArray(material.accessBasis)) continue
    for (const scope of material.accessBasis) {
      if (!scope || typeof scope !== 'object' || !('scopeType' in scope) || !('scopeId' in scope)
        || typeof scope.scopeId !== 'string') continue
      if (scope.scopeType === 'channel') integratedScopeIds.add(scope.scopeId)
      if (scope.scopeType === 'project' && scope.scopeId !== expectedId) {
        candidatePublicProjectIds.add(scope.scopeId)
      }
    }
  }
  const [integratedChannels, publicProjectChecks] = await Promise.all([
    integratedScopeIds.size === 0 ? Promise.resolve([]) : tx.channel.findMany({
      where: { id: { in: [...integratedScopeIds] }, dashboardId: dashboard.id, deletedAt: null },
      select: { id: true },
    }),
    candidatePublicProjectIds.size === 0 ? Promise.resolve([]) : Promise.all(
      [...candidatePublicProjectIds].map(async (projectId) =>
        (await publicProjectInSelectedTeam(context, projectId)) ? projectId : null,
      ),
    ),
  ])
  const sameAudience = new Set(integratedChannels.map((row) => row.id))
  const publicProjects = new Set(publicProjectChecks.filter((id): id is string => id !== null))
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
        && ((scope as { scopeId?: unknown }).scopeId === expectedId
          || publicProjects.has((scope as { scopeId: string }).scopeId)))
        || (!actor.guest && (scope as { scopeType?: unknown }).scopeType === 'organization'
          && (scope as { scopeId?: unknown }).scopeId === dashboard.organizationId)
        || (!actor.guest && (scope as { scopeType?: unknown }).scopeType === 'team'
          && (scope as { scopeId?: unknown }).scopeId === context.membership.selectedTeamId)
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
  return sources
}

/** Read all source-backed text and data together, including dashboard titles and insights. */
export const assertDashboardSourcesReadableForViewer = async (
  context: DashboardContext,
  dashboard: { id: string; projectId: string; organizationId: string },
  sourceIds: string[],
): Promise<void> => {
  const sources = await assertDashboardSourcesFitAudience(context, dashboard, sourceIds)
  const staticSources = sources.filter((source) => source.kind === 'static')
  if (staticSources.length === 0) return
  const results = await Promise.all(
    staticSources.map((source) => canReadDashboardSourceBasis(context, source.material?.accessBasis, dashboard.id)),
  )
  if (results.some((readable) => !readable)) {
    throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
  }
}

export const assertDashboardContentReadable = async (
  context: DashboardContext,
  dashboard: { id: string; projectId: string; organizationId: string; presentation: unknown },
  assertSources = assertDashboardSourcesReadableForViewer,
): Promise<void> => {
  const widgets = await context.prisma.dashboardWidget.findMany({
    where: { dashboardId: dashboard.id, organizationId: dashboard.organizationId }, select: { sourceId: true },
  })
  const presentation = DashboardPresentationSchema.parse(dashboard.presentation)
  const verifiedSourceIds = new Set<string>()
  const currentSourceIds = [...new Set([
    ...widgets.map((row) => row.sourceId), ...presentation.filters.map((row) => row.sourceId),
    ...presentation.attributions.map((row) => row.sourceId),
  ])]
  await assertSources(context, dashboard, currentSourceIds)
  for (const id of currentSourceIds) verifiedSourceIds.add(id)
  // The permanent shared conversation retains earlier derived data even when
  // its widget is removed. Scan its entire source floor without retaining the
  // growing history, skipping sources already verified in earlier batches.
  const batchSize = 100
  let beforeVersion: number | undefined
  for (;;) {
    const versions = await context.prisma.dashboardVersion.findMany({
      where: { dashboardId: dashboard.id, organizationId: dashboard.organizationId,
        ...(beforeVersion === undefined ? {} : { versionNumber: { lt: beforeVersion } }) },
      select: { widgets: true, presentation: true, versionNumber: true },
      orderBy: { versionNumber: 'desc' }, take: batchSize,
    })
    const uncheckedSourceIds = new Set<string>()
    for (const version of versions) {
      const previous = DashboardPresentationSchema.safeParse(version.presentation)
      if (!Array.isArray(version.widgets) || !previous.success) {
        throw new DashboardServiceError(409, 'DASHBOARD_HISTORY_INVALID', 'dashboard history needs review')
      }
      for (const widget of version.widgets) {
        const definition = WidgetDefinitionSchema.safeParse(
          widget && typeof widget === 'object' && !Array.isArray(widget) ? widget.spec : null,
        )
        if (!definition.success) {
          throw new DashboardServiceError(409, 'DASHBOARD_HISTORY_INVALID', 'dashboard history needs review')
        }
        if (!verifiedSourceIds.has(definition.data.sourceId)) uncheckedSourceIds.add(definition.data.sourceId)
      }
      for (const filter of previous.data.filters) {
        if (!verifiedSourceIds.has(filter.sourceId)) uncheckedSourceIds.add(filter.sourceId)
      }
      for (const attribution of previous.data.attributions) {
        if (!verifiedSourceIds.has(attribution.sourceId)) uncheckedSourceIds.add(attribution.sourceId)
      }
    }
    if (uncheckedSourceIds.size > 0) {
      await assertSources(context, dashboard, [...uncheckedSourceIds])
      for (const id of uncheckedSourceIds) verifiedSourceIds.add(id)
    }
    if (versions.length < batchSize) break
    beforeVersion = versions[versions.length - 1]!.versionNumber
  }
}
