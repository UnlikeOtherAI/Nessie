/** Versioned authoring and inspection through the dashboard service. */
import { createHash, randomUUID } from 'node:crypto'
import {
  DashboardDeltaOperationSchema,
  DashboardLayoutSchema,
  DashboardPresentationSchema,
  WidgetDefinitionSchema,
  formatZodIssues,
  type DashboardLayout,
} from '@nessie/schemas'
import {
  DashboardRevisionConflictError,
  dashboardDesignCheck,
  layoutDashboardRows,
  readDashboardDesignWidgets,
} from '@nessie/dashboard'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildDashboardContext, type DashboardToolServices } from './dashboard-context.js'
import { runDashboardAction as run } from './dashboard-tool-result.js'

type DashboardToolContext = Awaited<ReturnType<typeof buildDashboardContext>>

export const idForToolMutation = (context: BuiltinToolRuntimeContext, purpose: string): string => {
  if (!context.toolCallId) return randomUUID()
  const bytes = createHash('sha256')
    .update(['dashboard-tool', context.run.id, context.toolCallId, purpose].join('\0'), 'utf8')
    .digest().subarray(0, 16)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

export const applyAgentDelta = async (
  context: BuiltinToolRuntimeContext,
  dashboardContext: DashboardToolContext,
  services: DashboardToolServices,
  input: Omit<Parameters<DashboardToolServices['applyDelta']>[1], 'runId'> & { runId?: string },
) => {
  if (context.channel.dashboardId && context.channel.dashboardId !== input.dashboardId) {
    throw new Error('This conversation edits its own dashboard. Open the other dashboard conversation to edit it.')
  }
  const result = await services.applyDelta(dashboardContext, {
    ...input, mutationId: idForToolMutation(context, 'mutation'), runId: context.run.id,
  })
  if (!result.replayed) {
    await context.realtimeTransport.publishWs([{ kind: 'dashboard', dashboardId: input.dashboardId }], {
      event: 'dashboard.updated', data: { dashboardId: input.dashboardId, revision: result.dashboard.revision },
    })
  }
  return result
}

/**
 * Ends a committed change with the design check of the dashboard as it now is.
 *
 * The change has already landed, so a re-read that fails must not read as a
 * failed change: a model would send it again under a new mutation id, and an
 * added widget would be added twice.
 */
export const withDesignCheck = async (
  summary: string,
  dashboardContext: DashboardToolContext,
  services: DashboardToolServices,
  dashboardId: string,
): Promise<string> => {
  try {
    const dashboard = await services.getDashboardWithWidgets(dashboardContext, dashboardId)
    return `${summary}\n${dashboardDesignCheck(dashboard)}`
  } catch {
    return `${summary}\nDesign check unavailable; dashboard_read gives it.`
  }
}

const DeltaInput = z.object({
  dashboardId: z.string().uuid(),
  baseRevision: z.number().int().nonnegative(),
  operations: z.array(DashboardDeltaOperationSchema).min(1).max(50),
}).strict()

export const runDashboardDeltaTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  services: DashboardToolServices,
): Promise<ToolExecutionResult> => {
  const inputSummary = `dashboardId=${String(args.dashboardId ?? '')}`
  try {
    const input = DeltaInput.parse(args)
    if (input.operations.some((operation) => operation.type === 'set_widget_lock')) {
      throw new Error('Only a person can lock or unlock a dashboard widget.')
    }
    const dashboardContext = await buildDashboardContext(context, services)
    const result = await applyAgentDelta(context, dashboardContext, services, { ...input, runId: context.run.id })
    return {
      toolName: 'dashboard_delta_apply', inputSummary,
      outputPreview: await withDesignCheck(
        `Dashboard ${input.dashboardId} is at revision ${result.dashboard.revision}.`
          + (result.replayed ? ' This change was already applied.' : ' The change is visible live.'),
        dashboardContext, services, input.dashboardId,
      ),
    }
  } catch (error) {
    return { toolName: 'dashboard_delta_apply', inputSummary,
      outputPreview: `${error instanceof Error ? error.message : 'Dashboard change failed.'}`
        + (error instanceof DashboardRevisionConflictError
          ? ' Read dashboard_read again before reconciling a revision conflict.' : '') }
  }
}

const dashboardForWidget = async (
  context: DashboardToolContext,
  services: DashboardToolServices,
  widgetId: string,
) => {
  const widget = await services.prisma.dashboardWidget.findFirst({
    where: { id: widgetId, organizationId: context.actor.organizationId },
    select: { dashboardId: true },
  })
  if (!widget) throw new Error('Dashboard widget not found.')
  return services.getDashboardWithWidgets(context, widget.dashboardId)
}

export const runDashboardWidgetAddTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  services: DashboardToolServices,
): Promise<ToolExecutionResult> =>
  run('dashboard_widget_add', `dashboardId=${String(args.dashboardId ?? '')}`, async () => {
    const dashboardContext = await buildDashboardContext(context, services)
    const dashboardId = String(args.dashboardId ?? '')
    const dashboard = await services.getDashboardWithWidgets(dashboardContext, dashboardId)
    const widgetId = idForToolMutation(context, 'widget')
    const definition = WidgetDefinitionSchema.parse(args.definition)
    await applyAgentDelta(context, dashboardContext, services, {
      dashboardId,
      baseRevision: dashboard.revision,
      operations: [{ type: 'add_widget', widgetId, definition }],
    })
    const widget = await services.prisma.dashboardWidget.findUniqueOrThrow({ where: { id: widgetId } })
    return withDesignCheck(
      `Added a ${widget.kind} widget (id=${widget.id}).`, dashboardContext, services, dashboardId,
    )
  })

export const runDashboardWidgetUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  services: DashboardToolServices,
): Promise<ToolExecutionResult> =>
  run('dashboard_widget_update', `widgetId=${String(args.widgetId ?? '')}`, async () => {
    const dashboardContext = await buildDashboardContext(context, services)
    const widgetId = String(args.widgetId ?? '')
    const dashboard = await dashboardForWidget(dashboardContext, services, widgetId)
    const definition = WidgetDefinitionSchema.parse(args.definition)
    await applyAgentDelta(context, dashboardContext, services, {
      dashboardId: dashboard.id,
      baseRevision: dashboard.revision,
      operations: [{ type: 'update_widget', widgetId, definition }],
    })
    return withDesignCheck('Updated the widget.', dashboardContext, services, dashboard.id)
  })

export const runDashboardWidgetRemoveTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  services: DashboardToolServices,
): Promise<ToolExecutionResult> =>
  run('dashboard_widget_remove', `widgetId=${String(args.widgetId ?? '')}`, async () => {
    const dashboardContext = await buildDashboardContext(context, services)
    const widgetId = String(args.widgetId ?? '')
    const dashboard = await dashboardForWidget(dashboardContext, services, widgetId)
    await applyAgentDelta(context, dashboardContext, services, {
      dashboardId: dashboard.id,
      baseRevision: dashboard.revision,
      operations: [{ type: 'remove_widget', widgetId }],
    })
    return withDesignCheck(
      'Removed the widget. The dashboard\'s history keeps it recoverable.',
      dashboardContext, services, dashboard.id,
    )
  })

const MoveRows = z.array(z.object({
  widgetIds: z.array(z.string()),
  widths: z.array(z.number().int()).optional(),
  height: z.number().int().optional(),
}).strict())

/**
 * Exact placement. Smaller breakpoints are derived rather than authored: a
 * model should not have to reason about three grids to move one card.
 */
const layoutFromRects = (value: unknown): DashboardLayout => {
  const rects = DashboardLayoutSchema.shape.lg.parse(value)
  return {
    lg: rects,
    md: rects.map((rect) => ({ ...rect, x: 0, w: Math.min(rect.w, 8) })),
    sm: rects.map((rect) => ({ ...rect, x: 0, w: 4 })),
  }
}

const layoutFromRows = (
  value: unknown,
  dashboard: Awaited<ReturnType<DashboardToolServices['getDashboardWithWidgets']>>,
): DashboardLayout => {
  const rows = MoveRows.safeParse(value)
  if (!rows.success) {
    throw new Error('rows must be [{ widgetIds: [widgetId, ...], widths?, height? }], top to bottom: '
      + formatZodIssues(rows.error, { emptyPathLabel: 'rows', separator: ' — ' }))
  }
  return layoutDashboardRows(rows.data, readDashboardDesignWidgets(dashboard.widgets))
}

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`

export const runDashboardWidgetMoveTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  services: DashboardToolServices,
): Promise<ToolExecutionResult> =>
  run('dashboard_widget_move', `dashboardId=${String(args.dashboardId ?? '')}`, async () => {
    const dashboardContext = await buildDashboardContext(context, services)
    const dashboardId = String(args.dashboardId ?? '')
    const dashboard = await services.getDashboardWithWidgets(dashboardContext, dashboardId)

    const byRows = args.rows !== undefined && args.rows !== null
    const byRects = args.rects !== undefined && args.rects !== null
    if (byRows === byRects) {
      throw new Error('Send exactly one of rows or rects: rows to arrange the dashboard, rects for exact placement.')
    }
    const layout = byRows ? layoutFromRows(args.rows, dashboard) : layoutFromRects(args.rects)
    // Either way it is one `set_layout`: the service validates the layout,
    // keeps a person's locks and claims the revision exactly as for a drag.
    await applyAgentDelta(context, dashboardContext, services, {
      dashboardId,
      baseRevision: dashboard.revision,
      operations: [{ type: 'set_layout', layout }],
    })
    const widgets = plural(layout.lg.length, 'widget')
    return withDesignCheck(
      byRows
        ? `Arranged ${widgets} in ${plural((args.rows as unknown[]).length, 'row')}.`
        : `Rearranged ${widgets}.`,
      dashboardContext, services, dashboardId,
    )
  })

export const runDashboardPresentationUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  services: DashboardToolServices,
): Promise<ToolExecutionResult> =>
  run('dashboard_presentation_update', `dashboardId=${String(args.dashboardId ?? '')}`, async () => {
    const dashboardContext = await buildDashboardContext(context, services)
    const dashboardId = String(args.dashboardId ?? '')
    const dashboard = await services.getDashboardWithWidgets(dashboardContext, dashboardId)
    const presentation = DashboardPresentationSchema.parse(args.presentation)
    await applyAgentDelta(context, dashboardContext, services, {
      dashboardId,
      baseRevision: dashboard.revision,
      operations: [{ type: 'set_presentation', presentation }],
    })
    return withDesignCheck(
      'Updated dashboard filters, insights, styling, and source-note display.',
      dashboardContext, services, dashboardId,
    )
  })

export const renderDashboardAuthoringState = (dashboard: Awaited<ReturnType<DashboardToolServices['getDashboardWithWidgets']>>) =>
  JSON.stringify({ dashboardId: dashboard.id, title: dashboard.title,
    projectId: dashboard.projectId, revision: dashboard.revision,
    layout: dashboard.layout, presentation: dashboard.presentation,
    widgets: dashboard.widgets.map((widget) => ({ widgetId: widget.id, sourceId: widget.sourceId,
      locked: widget.lockedAt !== null, definition: widget.spec })) })

/** Creation owns provisioning; inspection only exposes its existing address. */
export const readDashboardConversationAddress = async (services: DashboardToolServices, dashboardId: string) => {
  const channel = await services.prisma.channel.findFirst({
    where: { dashboardId, deletedAt: null }, select: {
      id: true, threads: { where: { agentId: { not: null } }, take: 1, select: { id: true } },
    },
  })
  return channel ? { channelId: channel.id, threadId: channel.threads[0]?.id ?? null } : null
}
