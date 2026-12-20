import { isSelectedTeam } from '@nessie/db'
import { latestEligibleCorrectionCreatedAt } from '@nessie/memory'
import type { AgenticToolResult } from '../tools.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

export type RetroTraceToolCall = {
  durationMs: number | null
  id: string
  inputSummary: string
  outputPreview: string | null
  startedAt: Date | string
  success: boolean | null
  toolName: string
}

export type RetroTraceRun = {
  createdAt: Date | string
  id: string
  status: string
  ticketWorkId: string | null
  toolCalls: readonly RetroTraceToolCall[]
}

export type RetroWindowMetrics = {
  avgToolCallsPerRun: number
  failedRunCount: number
  failedToolCalls: number
  maxToolCallsPerRun: number
  runCount: number
  toolErrorRate: number
  totalToolCalls: number
}

export type RetroToolErrorHotspot = {
  failCount: number
  sampleErrorPreview: string | null
  sampleInputSummary: string
  sampleRunId: string
  sampleToolCallId: string
  toolName: string
  totalCount: number
}

export type RetroWheelSpinningRun = {
  consecutiveFailCount: number
  consecutiveFailTool: string | null
  createdAt: string
  runId: string
  status: string
  toolCallCount: number
}

export type RetroRunTraceSummary = {
  inflectionComparison: {
    after: RetroWindowMetrics
    before: RetroWindowMetrics
    sinceIso: string
  } | null
  metrics: RetroWindowMetrics
  toolErrorHotspots: RetroToolErrorHotspot[]
  wheelSpinningRuns: RetroWheelSpinningRun[]
}

const FAILED_RUN_STATUSES = new Set(['failed'])
const TERMINAL_RUN_STATUSES = ['completed', 'failed', 'cancelled'] as const
const MAX_TOOL_CALLS_PER_RUN = 80

const clamp = (value: string | null | undefined, max: number): string | null => {
  if (!value) return null
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  return normalized.length <= max ? normalized : `${normalized.slice(0, max - 1)}…`
}

const toMs = (value: Date | string): number =>
  value instanceof Date ? value.getTime() : Date.parse(value)

const toIso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString()

const computeWindowMetrics = (runs: readonly RetroTraceRun[]): RetroWindowMetrics => {
  const runCount = runs.length
  if (runCount === 0) {
    return {
      avgToolCallsPerRun: 0,
      failedRunCount: 0,
      failedToolCalls: 0,
      maxToolCallsPerRun: 0,
      runCount: 0,
      toolErrorRate: 0,
      totalToolCalls: 0,
    }
  }
  let failedRunCount = 0
  let totalToolCalls = 0
  let failedToolCalls = 0
  let maxToolCallsPerRun = 0
  for (const run of runs) {
    if (FAILED_RUN_STATUSES.has(run.status)) failedRunCount += 1
    const count = run.toolCalls.length
    totalToolCalls += count
    if (count > maxToolCallsPerRun) maxToolCallsPerRun = count
    for (const call of run.toolCalls) {
      if (call.success === false) failedToolCalls += 1
    }
  }
  return {
    avgToolCallsPerRun: Number((totalToolCalls / runCount).toFixed(1)),
    failedRunCount,
    failedToolCalls,
    maxToolCallsPerRun,
    runCount,
    toolErrorRate: totalToolCalls > 0 ? Number((failedToolCalls / totalToolCalls).toFixed(3)) : 0,
    totalToolCalls,
  }
}

/**
 * Pure, deterministic trace summarizer for engineering retrospectives:
 * surfaces failing tool hotspots (with exact runId/toolCallId), repeated
 * consecutive failure retries (wheel-spinning — never successful high-volume
 * runs), and optional before/after inflection metrics.
 */
export const summarizeRetroRunTraces = (
  runs: readonly RetroTraceRun[],
  sinceIso?: string | null,
): RetroRunTraceSummary => {
  const metrics = computeWindowMetrics(runs)

  const hotspotMap = new Map<string, RetroToolErrorHotspot>()
  const wheelSpinningRuns: RetroWheelSpinningRun[] = []

  for (const run of runs) {
    let runBestFailTool: string | null = null
    let runBestFailStreak = 0
    let currentTool: string | null = null
    let currentStreak = 0

    for (const call of run.toolCalls) {
      let entry = hotspotMap.get(call.toolName)
      if (!entry) {
        entry = {
          failCount: 0,
          sampleErrorPreview: null,
          sampleInputSummary: clamp(call.inputSummary, 140) ?? '',
          sampleRunId: run.id,
          sampleToolCallId: call.id,
          toolName: call.toolName,
          totalCount: 0,
        }
        hotspotMap.set(call.toolName, entry)
      }
      entry.totalCount += 1

      if (call.success === false) {
        entry.failCount += 1
        if (!entry.sampleErrorPreview) {
          entry.sampleRunId = run.id
          entry.sampleToolCallId = call.id
          entry.sampleInputSummary = clamp(call.inputSummary, 140) ?? ''
          entry.sampleErrorPreview = clamp(call.outputPreview, 180)
        }
        if (currentTool === call.toolName) {
          currentStreak += 1
        } else {
          currentTool = call.toolName
          currentStreak = 1
        }
        if (currentStreak > runBestFailStreak) {
          runBestFailStreak = currentStreak
          runBestFailTool = call.toolName
        }
      } else {
        currentTool = null
        currentStreak = 0
      }
    }

    if (runBestFailStreak >= 2) {
      wheelSpinningRuns.push({
        consecutiveFailCount: runBestFailStreak,
        consecutiveFailTool: runBestFailTool,
        createdAt: toIso(run.createdAt),
        runId: run.id,
        status: run.status,
        toolCallCount: run.toolCalls.length,
      })
    }
  }

  const toolErrorHotspots = [...hotspotMap.values()]
    .filter((item) => item.failCount > 0)
    .sort((a, b) => b.failCount - a.failCount || b.totalCount - a.totalCount)
    .slice(0, 6)

  wheelSpinningRuns.sort(
    (a, b) => b.consecutiveFailCount - a.consecutiveFailCount || b.toolCallCount - a.toolCallCount,
  )

  let inflectionComparison: RetroRunTraceSummary['inflectionComparison'] = null
  if (sinceIso) {
    const cutoff = Date.parse(sinceIso)
    if (Number.isFinite(cutoff)) {
      const before = runs.filter((run) => toMs(run.createdAt) < cutoff)
      const after = runs.filter((run) => toMs(run.createdAt) >= cutoff)
      inflectionComparison = {
        after: computeWindowMetrics(after),
        before: computeWindowMetrics(before),
        sinceIso: new Date(cutoff).toISOString(),
      }
    }
  }

  return {
    inflectionComparison,
    metrics,
    toolErrorHotspots,
    wheelSpinningRuns: wheelSpinningRuns.slice(0, 5),
  }
}

type BasisScopeRow = { scopeId: string; scopeType: string }

/**
 * Positive containment check: a prior run's trace is only admissible into the
 * current room when EVERY basis scope on both the run and its trigger message
 * is already implied by this exact destination channel (never `user`, `email`,
 * `email_conversation`, `agent`, `team`, or any other channel/project), and
 * the trigger message carried zero private-conversation disclosure sources.
 */
export const isRetroRunAdmissibleForChannel = (
  run: {
    basisScopes: readonly BasisScopeRow[]
    triggerMessage?: {
      basisScopes: readonly BasisScopeRow[]
      disclosureSources: readonly { sourceChannelId: string }[]
    } | null
  },
  destination: { channelId: string; isSharedProjectChannel: boolean; projectId: string | null },
): boolean => {
  if ((run.triggerMessage?.disclosureSources.length ?? 0) > 0) return false
  const allScopes = [...run.basisScopes, ...(run.triggerMessage?.basisScopes ?? [])]
  return allScopes.every((scope) => {
    if (destination.isSharedProjectChannel) {
      return destination.projectId !== null
        && scope.scopeType === 'project'
        && scope.scopeId === destination.projectId
    }
    if (scope.scopeType === 'channel' && scope.scopeId === destination.channelId) return true
    if (
      destination.projectId !== null
      && scope.scopeType === 'project'
      && scope.scopeId === destination.projectId
    ) {
      return true
    }
    return false
  })
}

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
