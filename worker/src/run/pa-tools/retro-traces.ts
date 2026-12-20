import { isSelectedTeam } from '@nessie/db'
import { listActiveCorrections } from '@nessie/memory'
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

const FAILED_RUN_STATUSES = new Set(['failed', 'error', 'cancelled', 'timed_out'])
const WHEEL_SPIN_CALL_THRESHOLD = 20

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
 * surfaces failing tool hotspots (with exact runId/toolCallId), consecutive
 * retry / wheel-spinning runs, and optional before/after inflection metrics.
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

    if (runBestFailStreak >= 2 || run.toolCalls.length >= WHEEL_SPIN_CALL_THRESHOLD) {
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

  const runs = await context.prisma.run.findMany({
    where: {
      agentId: context.agentId,
      createdAt: { gte: sinceDate },
      id: { not: context.run.id },
      thread: isSharedProjectChannel
        ? {
          channel: {
            deletedAt: null,
            dmKey: null,
            organizationId: context.channel.organizationId,
            projectId: context.channel.projectId!,
            visibility: 'public',
          },
        }
        : { channelId: context.channel.id },
      ...(isSharedProjectChannel
        ? {
          basisScopes: {
            none: {
              scopeType: { in: ['user', 'channel', 'email_mailbox', 'email_conversation'] },
            },
          },
        }
        : {}),
    },
    select: {
      createdAt: true,
      id: true,
      status: true,
      ticketWorkId: true,
      toolCalls: {
        orderBy: { startedAt: 'asc' },
        select: {
          durationMs: true,
          id: true,
          inputSummary: true,
          outputPreview: true,
          startedAt: true,
          success: true,
          toolName: true,
        },
        take: 80,
      },
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
  })

  if (isSharedProjectChannel && context.channel.projectId) {
    context.consumedSources?.add({ scopeId: context.channel.projectId, scopeType: 'project' })
  }

  let sinceIso = typeof args.sinceIso === 'string' && args.sinceIso.trim() ? args.sinceIso.trim() : null
  if (!sinceIso && context.memoryCaptureConfig?.pool) {
    const active = await listActiveCorrections(
      {
        agentId: context.agentId,
        channelId: context.channel.id,
        limit: 1,
        organizationId: context.channel.organizationId,
        projectId: context.channel.projectId ?? null,
        teamId,
      },
      context.memoryCaptureConfig.pool,
    )
    if (active[0]?.createdAt) sinceIso = new Date(active[0].createdAt).toISOString()
  }

  const summary = summarizeRetroRunTraces(runs, sinceIso)
  return {
    inputSummary,
    output: JSON.stringify(
      {
        days,
        scope: isSharedProjectChannel ? 'project_public_runs' : 'current_channel_runs',
        ...summary,
      },
      null,
      2,
    ),
    success: true,
  }
}
