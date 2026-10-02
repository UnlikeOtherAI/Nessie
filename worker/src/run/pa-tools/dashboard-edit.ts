/** Versioned authoring and inspection through the dashboard service. */
import { createHash, randomUUID } from 'node:crypto'
import { DashboardDeltaOperationSchema } from '@nessie/schemas'
import { DashboardRevisionConflictError } from '@nessie/dashboard'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildDashboardContext, type DashboardToolServices } from './dashboard-context.js'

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
  dashboardContext: Awaited<ReturnType<typeof buildDashboardContext>>,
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
      outputPreview: `Dashboard ${input.dashboardId} is at revision ${result.dashboard.revision}.`
        + (result.replayed ? ' This change was already applied.' : ' The change is visible live.'),
    }
  } catch (error) {
    return { toolName: 'dashboard_delta_apply', inputSummary,
      outputPreview: `${error instanceof Error ? error.message : 'Dashboard change failed.'}`
        + (error instanceof DashboardRevisionConflictError
          ? ' Read dashboard_read again before reconciling a revision conflict.' : '') }
  }
}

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
