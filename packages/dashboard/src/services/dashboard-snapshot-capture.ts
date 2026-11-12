import type { Prisma } from '@prisma/client'
import { assertDashboardAccess } from '../access.js'
import { DashboardServiceError, dashboardTransactionContext, type DashboardContext } from './dashboards.js'
import { assertDashboardContentReadable, assertDashboardSourcesReadableForViewer } from './dashboard-source-access.js'

/**
 * Freezes a widget: its validated spec plus the exact dataset behind it, copied
 * so later edits and retention cannot change what was quoted.
 */
export const freezeWidgetSnapshot = async (
  context: DashboardContext,
  input: { widgetId: string; byAgent?: boolean },
) => {
  context = { ...context, sourceAuthorities: new Map(), staticSourceAuthorities: new Map() }
  const { prisma, actor } = context
  await assertDashboardAccess({
    prisma,
    membership: context.membership,
    actor,
    resource: { type: 'widget', id: input.widgetId },
    capability: 'view',
  })

  const widget = await prisma.dashboardWidget.findFirst({
    where: { id: input.widgetId, organizationId: actor.organizationId },
    include: {
      source: { select: { latestDatasetId: true, authorityUserId: true } },
      dashboard: { select: { projectId: true, presentation: true, project: { select: { archivedAt: true } } } },
    },
  })
  if (!widget) {
    throw new DashboardServiceError(404, 'DASHBOARD_WIDGET_NOT_FOUND', 'widget not found')
  }
  const datasetId = widget.dashboard.project.archivedAt
    ? widget.archivedProjectDatasetId : widget.source.latestDatasetId
  if (!datasetId) {
    throw new DashboardServiceError(
      409,
      'DASHBOARD_NO_DATA_TO_FREEZE',
      'this widget has no data yet, so there is no moment to freeze',
    )
  }
  await assertDashboardContentReadable(context, {
    id: widget.dashboardId, organizationId: actor.organizationId, ...widget.dashboard,
  })
  await assertDashboardSourcesReadableForViewer(context, {
    id: widget.dashboardId, organizationId: actor.organizationId, projectId: widget.dashboard.projectId,
  }, [widget.sourceId])

  if (!('$transaction' in prisma)) throw new DashboardServiceError(500,
    'DASHBOARD_TRANSACTION_REQUIRED', 'snapshot capture needs a root database client')
  return prisma.$transaction(async tx => {
    const scoped = dashboardTransactionContext(context, tx)
    await tx.$queryRaw`SELECT id FROM dashboards WHERE id = ${widget.dashboardId}::uuid FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM dashboard_widgets WHERE id = ${widget.id}::uuid FOR UPDATE`
    await assertDashboardAccess({ ...scoped, resource: { type: 'widget', id: widget.id }, capability: 'view' })
    const current = await tx.dashboardWidget.findUnique({ where: { id: widget.id }, include: { dashboard: true } })
    if (!current || JSON.stringify(current.spec) !== JSON.stringify(widget.spec)
      || JSON.stringify(current.dashboard.presentation) !== JSON.stringify(widget.dashboard.presentation)) {
      throw new DashboardServiceError(409, 'DASHBOARD_CHANGED', 'Read the current dashboard again.')
    }
    await assertDashboardContentReadable(scoped, current.dashboard)
    return tx.dashboardWidgetSnapshot.create({
      data: {
        organizationId: actor.organizationId,
        widgetId: widget.id,
        dashboardId: widget.dashboardId,
        kind: widget.kind,
        schemaVersion: widget.schemaVersion,
        spec: widget.spec as Prisma.InputJsonValue,
        presentation: widget.dashboard.presentation as Prisma.InputJsonValue,
        datasetId,
        takenByType: input.byAgent ? 'agent' : 'user',
        takenById: actor.userId,
        authorityLabel: null,
      },
      })
  })
}

