import {
  DashboardDatasetSchema, DashboardPresentationSchema, projectDashboardResult,
  type DashboardWidgetProjection,
} from '@nessie/schemas'
import { assertDashboardAccess } from '../access.js'
import { DashboardServiceError, readStoredWidgetSpec, type DashboardContext } from './dashboards.js'
import { assertDashboardContentReadable, assertDashboardSourcesReadableForViewer } from './dashboard-source-access.js'
import { applyPresentationFilters } from './dashboard-result-filters.js'

/**
 * Renders a frozen snapshot.
 *
 * A snapshot never fetches and never follows later widget edits — that is the
 * whole point of freezing one. It is always `fresh` relative to the moment it
 * captured, and carries that moment so the reader knows what they are looking
 * at rather than mistaking it for live data.
 */
export const loadSnapshotProjection = async (
  context: DashboardContext,
  snapshotId: string,
  loadDataset: (attachmentId: string) => Promise<unknown>,
): Promise<DashboardWidgetProjection> => {
  context = { ...context, sourceAuthorities: new Map(), staticSourceAuthorities: new Map() }
  await assertDashboardAccess({
    prisma: context.prisma,
    membership: context.membership,
    actor: context.actor,
    resource: { type: 'widget_snapshot', id: snapshotId },
    capability: 'view',
  })

  const snapshot = await context.prisma.dashboardWidgetSnapshot.findFirst({
    where: { id: snapshotId, organizationId: context.actor.organizationId },
    include: { dataset: { select: { attachmentId: true, fetchedAt: true } } },
  })
  if (!snapshot) {
    throw new DashboardServiceError(404, 'DASHBOARD_SNAPSHOT_NOT_FOUND', 'snapshot not found')
  }
  const datasetOwner = await context.prisma.dashboardDataset.findFirst({
    where: { id: snapshot.datasetId, organizationId: context.actor.organizationId },
    select: { sourceId: true },
  })
  if (!datasetOwner) throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
  // A snapshot carries a dashboard id, not a relation, so the project is a
  // second read. The frozen data is the snapshot's; the *address* is the
  // dashboard's, and a dashboard can move between projects after a freeze —
  // so this reads the dashboard now rather than trusting a copy taken then.
  const owner = await context.prisma.dashboard.findFirst({
    where: { id: snapshot.dashboardId, organizationId: context.actor.organizationId },
    select: { projectId: true, presentation: true },
  })
  if (!owner) {
    throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  }
  await assertDashboardContentReadable(context, {
    id: snapshot.dashboardId, organizationId: context.actor.organizationId, ...owner,
  })
  await assertDashboardSourcesReadableForViewer(context, {
    id: snapshot.dashboardId, organizationId: context.actor.organizationId, projectId: owner.projectId,
  }, [datasetOwner.sourceId])

  const base = {
    widgetId: snapshot.widgetId,
    dashboardId: snapshot.dashboardId,
    projectId: owner.projectId,
    kind: snapshot.kind as DashboardWidgetProjection['kind'],
    schemaVersion: snapshot.schemaVersion,
    snapshotId: snapshot.id,
    ...(snapshot.authorityLabel ? { authorityLabel: snapshot.authorityLabel } : {}),
  }

  // Legacy snapshots never captured filtering. Today's filters cannot repair their history.
  const frozenPresentation = DashboardPresentationSchema.safeParse(snapshot.presentation)
  if (snapshot.presentation === null || !frozenPresentation.success) return { ...base, state: 'unsupported' }
  const definition = readStoredWidgetSpec(snapshot.spec)
  if (!definition || definition.sourceId !== datasetOwner.sourceId) return { ...base, state: 'unsupported' }

  let raw: ReturnType<typeof DashboardDatasetSchema.parse> | null = null
  try {
    raw = DashboardDatasetSchema.parse(await loadDataset(snapshot.dataset.attachmentId))
  } catch {
    // Storage failure does not bypass the final permission check below.
  }
  // Storage can yield while the recipient's grant, container or selected team changes.
  // Keep admission outside the storage catch: denial must not disclose even the frozen spec.
  await assertDashboardAccess({ ...context, resource: { type: 'widget_snapshot', id: snapshotId }, capability: 'view' })
  const currentOwner = await context.prisma.dashboard.findFirst({
    where: { id: snapshot.dashboardId, organizationId: context.actor.organizationId },
    select: { projectId: true, presentation: true },
  })
  if (!currentOwner) throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  await assertDashboardContentReadable(context, {
    id: snapshot.dashboardId, organizationId: context.actor.organizationId, ...currentOwner,
  })
  await assertDashboardSourcesReadableForViewer(context, {
    id: snapshot.dashboardId, organizationId: context.actor.organizationId, projectId: currentOwner.projectId,
  }, [datasetOwner.sourceId])
  if (!raw) return { ...base, definition, state: 'error', errorCode: 'DATASET_UNREADABLE' }
  const dataset = applyPresentationFilters(raw, definition.sourceId, frozenPresentation.data)
  return {
    ...base,
    definition,
    dataset: projectDashboardResult(definition, dataset),
    state: dataset.rows.length === 0 ? 'empty' : 'fresh',
    fetchedAt: dataset.fetchedAt,
  }
}
