import { isSelectedTeam } from '@nessie/db'
import { latestEligibleCorrectionCreatedAt } from '@nessie/memory'
import {
  isRetroRunAdmissibleForChannel,
  summarizeRetroRunTraces,
  type RetroRunTraceSummary,
  type RetroToolErrorHotspot,
  type RetroTraceRun,
  type RetroTraceToolCall,
  type RetroWheelSpinningRun,
  type RetroWindowMetrics,
} from '@nessie/runtime'
import type { AgenticToolResult } from '../tools.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

export {
  isRetroRunAdmissibleForChannel,
  summarizeRetroRunTraces,
  type RetroRunTraceSummary,
  type RetroToolErrorHotspot,
  type RetroTraceRun,
  type RetroTraceToolCall,
  type RetroWheelSpinningRun,
  type RetroWindowMetrics,
}

const TERMINAL_RUN_STATUSES = ['completed', 'failed', 'cancelled'] as const
const MAX_TOOL_CALLS_PER_RUN = 80

const RUN_TRACE_SELECT = {
  basisScopes: { select: { scopeId: true, scopeType: true } },
  createdAt: true,
  id: true,
  status: true,
  ticketWorkId: true,
  toolCalls: {
    orderBy: { startedAt: 'asc' as const },
    select: {
      durationMs: true,
      id: true,
      inputSummary: true,
      outputPreview: true,
      startedAt: true,
      success: true,
      toolName: true,
    },
    take: MAX_TOOL_CALLS_PER_RUN + 1,
    where: { parentToolCallId: null },
  },
  triggerMessage: {
    select: {
      basisScopes: { select: { scopeId: true, scopeType: true } },
      disclosureSources: { select: { sourceChannelId: true } },
    },
  },
} as const

export const handleRetroRunTraces = async (
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
  inputSummary: string,
): Promise<AgenticToolResult> => {
  if (context.runContext?.emailTriggerReply || context.runContext?.sentryTriageScope) {
    return {
      correctable: true,
      inputSummary,
      output: 'Run trace inspection is unavailable in automated email or Sentry runs.',
      success: false,
    }
  }
  const teamId = context.channel.owningTeamId ?? context.actorContext.tenant.teamId ?? null
  if (!isSelectedTeam(teamId)) {
    return {
      correctable: true,
      inputSummary,
      output: 'Select a team before inspecting recent run traces.',
      success: false,
    }
  }

  const days = typeof args.days === 'number' && Number.isFinite(args.days)
    ? Math.max(1, Math.min(Math.floor(args.days), 30))
    : 14
  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit)
    ? Math.max(1, Math.min(Math.floor(args.limit), 40))
    : 20

  const sinceDate = new Date(Date.now() - days * 86_400_000)
  const isSharedProjectChannel = Boolean(
    context.channel.projectId && !context.channel.dmKey && context.runContext?.channel.visibility === 'public',
  )

  const baseWhere = {
    agentId: context.agentId,
    id: { not: context.run.id },
    status: { in: [...TERMINAL_RUN_STATUSES] },
    thread: isSharedProjectChannel
      ? {
        channel: {
          deletedAt: null,
          dmKey: null,
          organizationId: context.channel.organizationId,
          project: { teamId },
          projectId: context.channel.projectId!,
          visibility: 'public' as const,
        },
      }
      : {
        channel: {
          deletedAt: null,
          id: context.channel.id,
          organizationId: context.channel.organizationId,
        },
      },
  }

  let sinceIso = typeof args.sinceIso === 'string' && args.sinceIso.trim() ? args.sinceIso.trim() : null
  if (!sinceIso && context.memoryCaptureConfig?.pool) {
    sinceIso = await latestEligibleCorrectionCreatedAt(
      {
        agentId: context.agentId,
        channelId: context.channel.id,
        organizationId: context.channel.organizationId,
        projectId: context.channel.projectId ?? null,
        teamId,
      },
      context.memoryCaptureConfig.pool,
    )
  }

  const cutoffMs = sinceIso ? Date.parse(sinceIso) : Number.NaN
  const hasCutoffInWindow = Number.isFinite(cutoffMs) && cutoffMs > sinceDate.getTime()

  const rawRuns = hasCutoffInWindow
    ? await (async () => {
      const half = Math.max(1, Math.ceil(limit / 2))
      const cutoffDate = new Date(cutoffMs)
      const [afterRows, beforeRows] = await Promise.all([
        context.prisma.run.findMany({
          where: { ...baseWhere, createdAt: { gte: cutoffDate } },
          select: RUN_TRACE_SELECT,
          orderBy: { createdAt: 'desc' },
          take: half + 1,
        }),
        context.prisma.run.findMany({
          where: { ...baseWhere, createdAt: { gte: sinceDate, lt: cutoffDate } },
          select: RUN_TRACE_SELECT,
          orderBy: { createdAt: 'desc' },
          take: half + 1,
        }),
      ])
      return [...afterRows.slice(0, half), ...beforeRows.slice(0, half)]
    })()
    : await context.prisma.run.findMany({
      where: { ...baseWhere, createdAt: { gte: sinceDate } },
      select: RUN_TRACE_SELECT,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    })

  const truncatedRuns = !hasCutoffInWindow && rawRuns.length > limit
  const boundedRuns = truncatedRuns ? rawRuns.slice(0, limit) : rawRuns
  const destination = {
    channelId: context.channel.id,
    isSharedProjectChannel,
    projectId: context.channel.projectId ?? null,
  }
  const admittedRuns = boundedRuns.filter((run) => isRetroRunAdmissibleForChannel(run, destination))

  let truncatedToolCallRuns = 0
  const traceRuns: RetroTraceRun[] = admittedRuns.map((run) => {
    const truncatedCalls = run.toolCalls.length > MAX_TOOL_CALLS_PER_RUN
    if (truncatedCalls) truncatedToolCallRuns += 1
    for (const basis of run.basisScopes) {
      context.consumedSources?.add({ scopeId: basis.scopeId, scopeType: basis.scopeType })
    }
    return {
      createdAt: run.createdAt,
      id: run.id,
      status: run.status,
      ticketWorkId: run.ticketWorkId,
      toolCalls: truncatedCalls ? run.toolCalls.slice(0, MAX_TOOL_CALLS_PER_RUN) : run.toolCalls,
    }
  })

  if (traceRuns.length > 0) {
    if (isSharedProjectChannel && context.channel.projectId) {
      context.consumedSources?.add({ scopeId: context.channel.projectId, scopeType: 'project' })
    } else {
      context.consumedSources?.add({ scopeId: context.channel.id, scopeType: 'channel' })
    }
  }

  const summary = summarizeRetroRunTraces(traceRuns, sinceIso)
  return {
    inputSummary,
    output: JSON.stringify(
      {
        agentScope: 'current_agent_only',
        days,
        excludedRestrictedRuns: boundedRuns.length - admittedRuns.length,
        scope: isSharedProjectChannel ? 'project_public_runs' : 'current_channel_runs',
        truncatedRuns,
        truncatedToolCallRuns,
        ...summary,
      },
      null,
      2,
    ),
    success: true,
  }
}
