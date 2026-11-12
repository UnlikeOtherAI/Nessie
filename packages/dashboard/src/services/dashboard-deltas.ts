/**
 * The coherent, revisioned mutation path for dashboard titles and structure.
 *
 * The operation log is deliberately small and closed. It is applied inside one
 * transaction after a conditional revision claim, then recorded beside a full
 * snapshot. A retry with the same mutation id is harmless; a different stale
 * writer gets a conflict before any child row can change.
 */

import type { Prisma } from '@prisma/client'
import {
  DashboardDeltaSchema,
  DashboardLayoutSchema,
  DashboardOutputColumnsSchema,
  DashboardPresentationSchema,
  WidgetDefinitionSchema,
  assertWidgetBinding,
  type DashboardDelta,
  type DashboardWidgetKind,
} from '@nessie/schemas'
import { assertDashboardAccess } from '../access.js'
import { dashboardSourceWhere, assertDashboardSourcesFitAudience, assertDashboardContentReadable,
  assertDashboardSourceReadable, assertDashboardSourcesReadableForViewer } from './dashboard-source-access.js'
import { dashboardPresentationForReader } from './dashboard-presentation-read.js'
import { recordLayoutAutosaveVersion } from './dashboard-layout-versions.js'
import {
  dashboardTransactionContext,
  DashboardServiceError,
  summarizeChange,
  validateLayout,
  type DashboardContext,
} from './dashboards.js'

export class DashboardRevisionConflictError extends DashboardServiceError {
  constructor(readonly currentRevision: number) {
    super(409, 'DASHBOARD_REVISION_CONFLICT', 'This dashboard changed; reload before applying another edit.')
  }
}

type DeltaResult = {
  dashboard: { id: string; title: string; revision: number; layout: unknown; presentation: unknown }
  replayed: boolean
}

const canonicalize = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`
  }
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

const conflict = (revision: number): never => {
  throw new DashboardRevisionConflictError(revision)
}

const sourceColumns = async (
  tx: Prisma.TransactionClient,
  context: DashboardContext,
  sourceId: string,
) => {
  await assertDashboardSourceReadable(dashboardTransactionContext(context, tx), sourceId)
  const source = await tx.dashboardDataSource.findFirst({
    where: { ...dashboardSourceWhere(context), id: sourceId },
    select: { outputColumns: true },
  })
  if (!source) {
    throw new DashboardServiceError(404, 'DASHBOARD_SOURCE_NOT_FOUND', 'data source not found')
  }
  const columns = DashboardOutputColumnsSchema.safeParse(source.outputColumns)
  if (!columns.success) {
    throw new DashboardServiceError(409, 'DASHBOARD_SOURCE_INVALID', 'data source columns are invalid')
  }
  return columns.data
}

const assertDefinition = async (
  tx: Prisma.TransactionClient,
  context: DashboardContext,
  value: unknown,
) => {
  const definition = WidgetDefinitionSchema.parse(value)
  try {
    assertWidgetBinding(definition, await sourceColumns(tx, context, definition.sourceId))
  } catch (error) {
    throw new DashboardServiceError(
      400,
      'DASHBOARD_WIDGET_BINDING_INVALID',
      error instanceof Error ? error.message : 'binding does not match source columns',
    )
  }
  return definition
}

const assertPresentation = async (
  tx: Prisma.TransactionClient,
  context: DashboardContext,
  value: unknown,
) => {
  const presentation = DashboardPresentationSchema.parse(value)
  const seenFilters = new Set<string>()
  for (const filter of presentation.filters) {
    if (seenFilters.has(filter.id)) {
      throw new DashboardServiceError(400, 'DASHBOARD_FILTER_DUPLICATE', 'filter ids must be unique')
    }
    seenFilters.add(filter.id)
    const columns = await sourceColumns(tx, context, filter.sourceId)
    if (!columns.some((column) => column.key === filter.column)) {
      throw new DashboardServiceError(400, 'DASHBOARD_FILTER_COLUMN_INVALID', 'filter column is not on its source')
    }
  }
  for (const attribution of presentation.attributions) {
    await sourceColumns(tx, context, attribution.sourceId)
  }
  return presentation
}

export const applyDashboardDelta = async (
  context: DashboardContext,
  input: unknown,
  options: {
    authorType: 'user' | 'agent'
    runId?: string | null
    /** A person's layout autosave from edit mode (`dashboard-layout-versions.ts`). */
    versionIntent?: 'autosave'
  } = { authorType: 'user' },
): Promise<DeltaResult> => {
  const { dashboardId, ...deltaInput } = input as { dashboardId?: string } & Record<string, unknown>
  const delta: DashboardDelta = DashboardDeltaSchema.parse(deltaInput)
  if (typeof dashboardId !== 'string') {
    throw new DashboardServiceError(400, 'DASHBOARD_ID_REQUIRED', 'dashboardId is required')
  }

  await assertDashboardAccess({
    prisma: context.prisma,
    membership: context.membership,
    actor: context.actor,
    resource: { type: 'dashboard', id: dashboardId },
    capability: 'edit',
  })

  if (!('$transaction' in context.prisma)) {
    throw new DashboardServiceError(500, 'DASHBOARD_TRANSACTION_REQUIRED', 'dashboard mutations need a root database client')
  }
  const prisma = context.prisma
  const admittedContext: DashboardContext = {
    ...context, sourceAuthorities: new Map(), staticSourceAuthorities: new Map(),
  }
  const current = await prisma.dashboard.findFirst({ where: {
    id: dashboardId, organizationId: context.actor.organizationId,
  } })
  if (!current) throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  await assertDashboardContentReadable(admittedContext, current)
  const changedSources = delta.operations.flatMap((operation) =>
    operation.type === 'add_widget' || operation.type === 'update_widget' ? [operation.definition.sourceId]
      : operation.type === 'set_presentation' ? [
        ...operation.presentation.filters.map((filter) => filter.sourceId),
        ...operation.presentation.attributions.map((attribution) => attribution.sourceId),
      ] : [])
  await assertDashboardSourcesReadableForViewer(admittedContext, current, [...new Set(changedSources)])

  return prisma.$transaction(async (tx) => {
    const transactionContext = dashboardTransactionContext(admittedContext, tx)
    const replay = await tx.dashboardDelta.findUnique({
      where: { dashboardId_mutationId: { dashboardId, mutationId: delta.mutationId } },
      select: { operations: true, revision: true },
    })
    if (replay) {
      if (canonicalize(replay.operations) !== canonicalize(delta.operations)) {
        throw new DashboardServiceError(
          409,
          'DASHBOARD_MUTATION_ID_REUSED',
          'This dashboard mutation id was already used for a different edit.',
        )
      }
      const dashboard = await tx.dashboard.findFirst({
        where: { id: dashboardId, organizationId: context.actor.organizationId },
        select: { id: true, title: true, revision: true, layout: true, presentation: true,
          projectId: true, organizationId: true },
      })
      if (!dashboard) throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
      await assertDashboardContentReadable(transactionContext, dashboard)
      return { dashboard: { id: dashboard.id, title: dashboard.title, revision: dashboard.revision,
        layout: dashboard.layout,
        presentation: await dashboardPresentationForReader(transactionContext, dashboard.presentation),
      }, replayed: true }
    }

    const before = await tx.dashboard.findFirst({
      where: { id: dashboardId, organizationId: context.actor.organizationId, archivedAt: null },
      include: { widgets: { orderBy: { createdAt: 'asc' } } },
    })
    if (!before) throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
    if (before.revision !== delta.baseRevision) conflict(before.revision)
    await assertDashboardContentReadable(transactionContext, before)

    // Claim this exact revision before touching child rows. All public writers
    // call this function, so a competing writer now observes a stale revision.
    const claimed = await tx.dashboard.updateMany({
      where: { id: dashboardId, revision: delta.baseRevision },
      data: { revision: { increment: 1 } },
    })
    if (claimed.count !== 1) {
      const current = await tx.dashboard.findUnique({ where: { id: dashboardId }, select: { revision: true } })
      conflict(current?.revision ?? delta.baseRevision)
    }

    // Older dashboards have no initial version. Preserve the pre-edit sources
    // before a first delta removes them; retained chat must keep its audience.
    await tx.dashboardVersion.upsert({
      where: { dashboardId_versionNumber: { dashboardId, versionNumber: before.revision } },
      update: {},
      create: {
        organizationId: context.actor.organizationId, dashboardId, versionNumber: before.revision,
        layout: before.layout as Prisma.InputJsonValue, presentation: before.presentation as Prisma.InputJsonValue,
        widgets: before.widgets.map((widget) => ({
          id: widget.id, kind: widget.kind, spec: widget.spec,
        })) as unknown as Prisma.InputJsonValue,
        authorType: before.createdByType, authorId: before.createdBy, summary: 'Dashboard before its first recorded edit',
      },
    })
    const widgets = new Map(before.widgets.map((widget) => [widget.id, widget]))
    let title = before.title
    let layout = DashboardLayoutSchema.parse(before.layout)
    let presentation = DashboardPresentationSchema.parse(before.presentation)
    for (const operation of delta.operations) {
      switch (operation.type) {
        case 'set_metadata':
          title = operation.title
          break
        case 'add_widget': {
          if (widgets.has(operation.widgetId)) {
            throw new DashboardServiceError(409, 'DASHBOARD_WIDGET_EXISTS', 'widget id already exists')
          }
          const definition = await assertDefinition(tx, context, operation.definition)
          const widget = await tx.dashboardWidget.create({
            data: {
              id: operation.widgetId,
              organizationId: context.actor.organizationId,
              dashboardId,
              sourceId: definition.sourceId,
              kind: definition.kind,
              schemaVersion: definition.schemaVersion,
              spec: definition as unknown as Prisma.InputJsonValue,
            },
          })
          widgets.set(widget.id, widget)
          break
        }
        case 'update_widget': {
          const existing = widgets.get(operation.widgetId)
          if (!existing) throw new DashboardServiceError(404, 'DASHBOARD_WIDGET_NOT_FOUND', 'widget not found')
          if (existing.lockedAt && options.authorType === 'agent') {
            throw new DashboardServiceError(409, 'DASHBOARD_WIDGET_LOCKED', 'this widget is locked')
          }
          const definition = await assertDefinition(tx, context, operation.definition)
          const widget = await tx.dashboardWidget.update({
            where: { id: existing.id },
            data: {
              sourceId: definition.sourceId,
              kind: definition.kind,
              schemaVersion: definition.schemaVersion,
              spec: definition as unknown as Prisma.InputJsonValue,
            },
          })
          widgets.set(widget.id, widget)
          break
        }
        case 'remove_widget': {
          const existing = widgets.get(operation.widgetId)
          if (!existing) throw new DashboardServiceError(404, 'DASHBOARD_WIDGET_NOT_FOUND', 'widget not found')
          if (existing.lockedAt && options.authorType === 'agent') {
            throw new DashboardServiceError(409, 'DASHBOARD_WIDGET_LOCKED', 'this widget is locked')
          }
          await tx.dashboardWidget.delete({ where: { id: existing.id } })
          widgets.delete(existing.id)
          layout = {
            lg: layout.lg.filter((rect) => rect.widgetId !== existing.id),
            md: layout.md.filter((rect) => rect.widgetId !== existing.id),
            sm: layout.sm.filter((rect) => rect.widgetId !== existing.id),
          }
          break
        }
        case 'set_widget_lock': {
          if (options.authorType === 'agent') {
            throw new DashboardServiceError(403, 'DASHBOARD_LOCK_USER_ONLY', 'Only a person may change a widget lock')
          }
          const existing = widgets.get(operation.widgetId)
          if (!existing) throw new DashboardServiceError(404, 'DASHBOARD_WIDGET_NOT_FOUND', 'widget not found')
          const widget = await tx.dashboardWidget.update({
            where: { id: existing.id },
            data: { lockedAt: operation.locked ? new Date() : null },
          })
          widgets.set(widget.id, widget)
          break
        }
        case 'set_layout':
          layout = operation.layout
          break
        case 'set_presentation':
          // Removing a predicate widens a result just as changing its values does.
          if (canonicalize(presentation.filters) !== canonicalize(operation.presentation.filters)) {
            for (const filter of presentation.filters) {
              await assertDashboardSourceReadable(transactionContext, filter.sourceId)
            }
          }
          presentation = await assertPresentation(tx, context, operation.presentation)
          break
      }
    }

    const kinds = new Map<string, DashboardWidgetKind>(
      [...widgets.values()].map((widget) => [widget.id, widget.kind as DashboardWidgetKind]),
    )
    if (options.authorType === 'agent') {
      const previousLayout = DashboardLayoutSchema.parse(before.layout)
      for (const widget of before.widgets.filter((row) => row.lockedAt !== null)) {
        for (const breakpoint of ['lg', 'md', 'sm'] as const) {
          const previous = previousLayout[breakpoint].find((rect) => rect.widgetId === widget.id)
          const next = layout[breakpoint].find((rect) => rect.widgetId === widget.id)
          if (canonicalize(previous) !== canonicalize(next)) {
            throw new DashboardServiceError(403, 'DASHBOARD_WIDGET_LOCKED', 'A person locked this widget')
          }
        }
      }
    }
    validateLayout(layout, kinds)
    await assertDashboardSourcesFitAudience(
      transactionContext,
      before,
      [...new Set([
        ...[...widgets.values()].map((widget) => widget.sourceId),
        ...presentation.filters.map((filter) => filter.sourceId),
        ...presentation.attributions.map((attribution) => attribution.sourceId),
      ])],
      false,
    )
    await assertDashboardSourcesReadableForViewer(transactionContext, before,
      [...new Set([...widgets.values()].map((widget) => widget.sourceId))])
    const revision = delta.baseRevision + 1
    // Only a person's pure rearrangement collapses; every other write is its own version.
    const autosave = options.versionIntent === 'autosave' && options.authorType === 'user'
      && delta.operations.every((operation) => operation.type === 'set_layout')
    const dashboard = await tx.dashboard.update({
      where: { id: dashboardId },
      data: {
        title,
        layout: layout as unknown as Prisma.InputJsonValue,
        presentation: presentation as unknown as Prisma.InputJsonValue,
        ...(autosave ? {} : { openVersionId: null }),
      },
      select: { id: true, title: true, revision: true, layout: true, presentation: true },
    })
    if (before.title !== title) {
      await tx.channel.updateMany({
        where: { dashboardId, organizationId: context.actor.organizationId }, data: { label: title },
      })
      await tx.thread.updateMany({
        where: { channel: { dashboardId, organizationId: context.actor.organizationId },
          metadata: { path: ['dashboardId'], equals: dashboardId } },
        data: { title },
      })
    }

    const afterWidgets = [...widgets.values()]
    await tx.dashboardDelta.create({
      data: {
        organizationId: context.actor.organizationId,
        dashboardId,
        mutationId: delta.mutationId,
        baseRevision: delta.baseRevision,
        revision,
        operations: delta.operations as unknown as Prisma.InputJsonValue,
        authorType: options.authorType,
        authorId: context.actor.userId,
        runId: options.runId ?? null,
      },
    })
    const snapshotWidgets = afterWidgets.map((widget) => ({ id: widget.id, kind: widget.kind, spec: widget.spec }))
    const beforeShape = { widgets: before.widgets, layout: DashboardLayoutSchema.parse(before.layout) }
    const summary = (before.title !== title ? 'Renamed dashboard. ' : '') + summarizeChange(
      beforeShape,
      { widgets: afterWidgets, layout },
    )
    if (autosave) {
      const openVersionId = await recordLayoutAutosaveVersion(tx, {
        authorId: context.actor.userId,
        before: beforeShape,
        dashboardId,
        openVersionId: before.openVersionId,
        organizationId: context.actor.organizationId,
        previousRevision: before.revision,
        revision,
        snapshot: {
          layout: layout as unknown as Prisma.InputJsonValue,
          presentation: presentation as unknown as Prisma.InputJsonValue,
          widgets: snapshotWidgets,
        },
        summary,
      })
      await tx.dashboard.update({ where: { id: dashboardId }, data: { openVersionId }, select: { id: true } })
      return { dashboard: { ...dashboard,
      presentation: await dashboardPresentationForReader(transactionContext, dashboard.presentation),
      }, replayed: false }
    }
    await tx.dashboardVersion.create({
      data: {
        organizationId: context.actor.organizationId,
        dashboardId,
        versionNumber: revision,
        layout: layout as unknown as Prisma.InputJsonValue,
        presentation: presentation as unknown as Prisma.InputJsonValue,
        widgets: snapshotWidgets as unknown as Prisma.InputJsonValue,
        authorType: options.authorType,
        authorId: context.actor.userId,
        runId: options.runId ?? null,
        summary,
      },
    })
    return { dashboard: { ...dashboard,
        presentation: await dashboardPresentationForReader(transactionContext, dashboard.presentation),
      }, replayed: false }
  })
}
