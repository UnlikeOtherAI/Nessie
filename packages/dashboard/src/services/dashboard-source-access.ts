/** Source ownership and immutable provenance checks shared by every source reader. */
import { currentDashboardActor } from './dashboard-actor.js'
import type { Prisma } from '@prisma/client'
import { DashboardPresentationSchema, WidgetDefinitionSchema } from '@nessie/schemas'
import { projectOwningTeamId } from '@nessie/team-admin'
import { prepareDashboardSourceAuthority, consumeDashboardSourceAuthority } from './dashboard-source-authority.js'
import { DashboardServiceError, dashboardTransactionContext, type DashboardContext } from './dashboards.js'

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

export const publicProjectInSelectedTeam = async (context: DashboardContext, projectId: string): Promise<boolean> =>
  await context.membership.isProjectInSelectedTeam(projectId)
  && (await context.prisma.project.count({ where: {
    id: projectId, organizationId: context.actor.organizationId, visibility: 'public', deletedAt: null, channelRoot: false,
  } })) > 0

export const canReadDashboardSourceBasis = async (
  context: DashboardContext, basis: unknown, dashboardId?: string,
): Promise<boolean> => {
  await currentDashboardActor(context.prisma, context.actor, context.membership.selectedTeamId)
  if (!Array.isArray(basis) || basis.length === 0) return false
  const subjects = await context.membership.subjectsForActor(context.actor)
  for (const scope of basis) {
    if (!scope || typeof scope !== 'object') return false
    const { scopeType, scopeId } = scope as { scopeType?: unknown; scopeId?: unknown }
    if (typeof scopeType !== 'string' || typeof scopeId !== 'string') return false
    if (scopeType === 'organization' && scopeId === context.actor.organizationId) continue
    if (scopeType === 'user' && scopeId === context.actor.userId) continue
    if (scopeType === 'team' && scopeId === context.membership.selectedTeamId) continue
    if (scopeType === 'project' && await publicProjectInSelectedTeam(context, scopeId)) continue
    if (scopeType === 'channel') {
      const channel = await context.prisma.channel.findFirst({
        where: { id: scopeId, organizationId: context.actor.organizationId, deletedAt: null },
        select: { dashboardId: true, projectId: true },
      })
      if (!channel || !channel.projectId) return false
      // A room is in its project's team, a team's channel root included.
      if (await projectOwningTeamId(context.prisma, channel.projectId) !== context.membership.selectedTeamId) {
        return false
      }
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

/** Source grants never inherit a dashboard's audience or editor grant. */
export const canAccessHttpSource = async (context: DashboardContext, source: { id: string; createdBy: string },
  capability: 'use' | 'manage' = 'use'): Promise<boolean> => {
  const actor = await currentDashboardActor(context.prisma, context.actor, context.membership.selectedTeamId)
  if (source.createdBy === actor.userId) return true
  const subjects = await context.membership.subjectsForActor(actor)
  return await context.prisma.dashboardGrant.count({ where: {
    organizationId: actor.organizationId, resourceType: 'dashboard_source', resourceId: source.id,
    revokedAt: null, ...(capability === 'manage' ? { level: 'edit' } : {}),
    AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      { OR: subjects.map((subject) => ({ subjectType: subject.type, subjectId: subject.id })) }],
  } }) > 0
}

export const assertHttpSourceAccess = async (context: DashboardContext,
  source: { id: string; createdBy: string }, capability: 'use' | 'manage' = 'use') => {
  if (!await canAccessHttpSource(context, source, capability)) {
    throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
  }
}

export const assertDashboardSourceReadable = async (context: DashboardContext, sourceId: string): Promise<void> => {
  await currentDashboardActor(context.prisma, context.actor, context.membership.selectedTeamId)
  const source = await context.prisma.dashboardDataSource.findFirst({
    where: { ...dashboardSourceWhere(context), id: sourceId },
    select: { id: true, createdBy: true, kind: true, material: { select: { accessBasis: true } } },
  })
  if (!source || (source.kind === 'http' && !await canAccessHttpSource(context, source)) || (source.kind === 'static'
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
  authoring = true,
) => {
  if (dashboard.organizationId !== context.actor.organizationId
    || !await context.membership.isProjectInSelectedTeam(dashboard.projectId)) {
    throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  }
  const tx = context.prisma
  for (const sourceId of sourceIds) {
    const source = await tx.dashboardDataSource.findFirst({
      where: { ...dashboardSourceWhere(context), id: sourceId },
      select: { id: true, createdBy: true, kind: true, material: { select: { id: true } } },
    })
    if (!source || (source.kind === 'static' && !source.material)) {
      throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
    }
  }
  if (authoring) for (const sourceId of sourceIds) await assertDashboardSourceReadable(context, sourceId)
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
  const publicProjects = new Set<string>()
  for (const material of materials) {
    if (!Array.isArray(material.accessBasis)) continue
    for (const scope of material.accessBasis) {
      if (scope && typeof scope === 'object' && 'scopeType' in scope && 'scopeId' in scope
        && scope.scopeType === 'project' && typeof scope.scopeId === 'string'
        && scope.scopeId !== expectedId && await publicProjectInSelectedTeam(context, scope.scopeId)) {
        publicProjects.add(scope.scopeId)
      }
    }
  }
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
        || ((scope as { scopeType?: unknown }).scopeType === 'organization'
          && (scope as { scopeId?: unknown }).scopeId === dashboard.organizationId)
        || ((scope as { scopeType?: unknown }).scopeType === 'team'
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
}

/** Read all source-backed text and data together, including dashboard titles and insights. */
export const assertDashboardSourcesReadableForViewer = async (
  context: DashboardContext,
  dashboard: { id: string; projectId: string; organizationId: string },
  sourceIds: string[],
): Promise<void> => {
  await assertDashboardSourcesFitAudience(context, dashboard, sourceIds, false)
  for (const sourceId of sourceIds) {
    const source = await context.prisma.dashboardDataSource.findFirst({
      where: { ...dashboardSourceWhere(context), id: sourceId },
      include: { material: { select: { accessBasis: true } } },
    })
    if (source?.kind === 'http') {
      let prepared = context.sourceAuthorities?.get(source.id)
      if (!prepared) {
        if (!('$transaction' in context.prisma)) {
          throw new DashboardServiceError(409, 'SOURCE_CHANGED', 'Read the current dashboard before changing it.')
        }
        prepared = await prepareDashboardSourceAuthority(context.prisma, source, { reader: context.actor.sourceActor })
        context.sourceAuthorities?.set(source.id, prepared)
      }
      await consumeDashboardSourceAuthority(context.prisma, prepared)
    }
    if (!source || (source.kind === 'static'
      && !await canReadDashboardSourceBasis(context, source.material?.accessBasis, dashboard.id))) {
      throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
    }
  }
}

export const assertDashboardContentReadable = async (
  context: DashboardContext,
  dashboard: { id: string; projectId: string; organizationId: string; presentation: unknown },
): Promise<void> => {
  const widgets = await context.prisma.dashboardWidget.findMany({
    where: { dashboardId: dashboard.id, organizationId: dashboard.organizationId }, select: { sourceId: true },
  })
  const presentation = DashboardPresentationSchema.parse(dashboard.presentation)
  await assertDashboardSourcesReadableForViewer(context, dashboard, [...new Set([
    ...widgets.map((row) => row.sourceId), ...presentation.filters.map((row) => row.sourceId),
    ...presentation.attributions.map((row) => row.sourceId),
  ])])
  // The permanent shared conversation retains earlier derived data even when
  // its widget is removed. Scan its entire source floor without retaining the
  // growing history or a growing source-id set in memory.
  const batchSize = 100
  let beforeVersion: number | undefined
  for (;;) {
    const versions = await context.prisma.dashboardVersion.findMany({
      where: { dashboardId: dashboard.id, organizationId: dashboard.organizationId,
        ...(beforeVersion === undefined ? {} : { versionNumber: { lt: beforeVersion } }) },
      select: { widgets: true, presentation: true, versionNumber: true },
      orderBy: { versionNumber: 'desc' }, take: batchSize,
    })
    const sourceIds = new Set<string>()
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
        sourceIds.add(definition.data.sourceId)
      }
      for (const filter of previous.data.filters) sourceIds.add(filter.sourceId)
      for (const attribution of previous.data.attributions) sourceIds.add(attribution.sourceId)
    }
    await assertDashboardSourcesReadableForViewer(context, dashboard, [...sourceIds])
    if (versions.length < batchSize) break
    beforeVersion = versions[versions.length - 1]!.versionNumber
  }
}

/** Machine-only source grant management; dashboard result sharing never calls this. */
export const setDashboardSourceGrant = async (context: DashboardContext, input: {
  sourceId: string; userId: string; level: 'view' | 'edit' | null
}) => {
  const save = async (tx: Prisma.TransactionClient) => {
    const scoped = dashboardTransactionContext(context, tx)
    await tx.$queryRaw`SELECT id FROM dashboard_data_sources WHERE id = ${input.sourceId}::uuid FOR UPDATE`
    const source = await tx.dashboardDataSource.findFirst({ where: {
      ...dashboardSourceWhere(scoped), id: input.sourceId, kind: 'http',
    } })
    if (!source) throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
    await assertHttpSourceAccess(scoped, source, 'manage')
    // This is a product grant to a stable reference. Every use independently admits current selected-team membership.
    const where = { organizationId: context.actor.organizationId, resourceType: 'dashboard_source',
      resourceId: source.id, subjectType: 'user', subjectId: input.userId }
    await tx.dashboardGrant.updateMany({ where: { ...where, revokedAt: null }, data: { revokedAt: new Date() } })
    if (input.level) await tx.dashboardGrant.upsert({ where: { resourceType_resourceId_subjectType_subjectId: {
      resourceType: where.resourceType, resourceId: where.resourceId,
      subjectType: where.subjectType, subjectId: where.subjectId,
    } }, create: { ...where, level: input.level, createdBy: context.actor.userId },
    update: { level: input.level, revokedAt: null, expiresAt: null, createdBy: context.actor.userId } })
    return { updated: true }
  }
  return '$transaction' in context.prisma ? context.prisma.$transaction(save) : save(context.prisma)
}
