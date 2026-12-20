import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { latestEligibleCorrectionCreatedAt } from '@nessie/memory'
import {
  isAgentAccessibleToActor,
  isRetroRunAdmissibleForChannel,
  projectContentReadLevel,
  summarizeRetroRunTraces,
  type RetroTraceRun,
} from '@nessie/runtime'
import { isAdminActor } from '@nessie/schemas'
import { projectInTeamWhere } from '@nessie/team-admin'
import { z } from 'zod'

import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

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

const projectId = z.string().uuid().describe('A project id from nessie_project_list.')
const agentId = z.string().uuid().describe('An engineering agent id from nessie_agent_list.')

export const retroTraceTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_retro_run_traces',
    title: 'Inspect recent engineering run traces',
    description:
      'Summarize recent terminal runs for an engineering agent in a project’s public channels: tool error '
      + 'hotspots (with exact run and tool call ids), consecutive-failure wheel-spinning runs, and optional '
      + 'before/after inflection metrics (defaulting to the latest recorded correction).',
    effect: 'read',
    requiredScope: 'coding_sessions_read',
    inputSchema: {
      agentId,
      days: z.number().int().min(1).max(30).optional().describe('Lookback window in days (default 14, max 30).'),
      limit: z.number().int().min(1).max(40).optional().describe('Max terminal runs to inspect (default 20, max 40).'),
      projectId,
      sinceIso: z.string().datetime().optional().describe('Optional ISO timestamp for before/after inflection comparison.'),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'coding_sessions_read')
      const actor = context.actorContext
      const teamId = selectedTeamIdOf(actor.tenant)
      const organizationId = actor.tenant.organizationId
      const userId = actor.actor.actorId
      const isOrgAdmin = isAdminActor(actor)

      const parsedProjectId = projectId.parse(input.projectId)
      const parsedAgentId = agentId.parse(input.agentId)

      const project = await context.prisma.project.findFirst({
        where: {
          channelRoot: false,
          deletedAt: null,
          id: parsedProjectId,
          organizationId,
          AND: [projectInTeamWhere(teamId, userId)],
        },
        select: {
          id: true,
          teamId: true,
          visibility: true,
          members: { where: { userId }, select: { userId: true }, take: 1 },
        },
      })
      if (!project) return { code: 'PROJECT_NOT_FOUND', error: 'Project not found.' }

      const access = projectContentReadLevel({
        visibility: project.visibility,
        isMember: project.members.length > 0,
        isOrganizationAdmin: isOrgAdmin,
      })
      if (access !== 'full') return { code: 'PROJECT_ACCESS_DENIED', error: 'Project access denied.' }

      const effectiveTeamId = project.teamId ?? (isSelectedTeam(teamId) ? teamId : null)
      if (!isSelectedTeam(effectiveTeamId)) {
        return { code: 'TEAM_REQUIRED', error: 'Select a team before inspecting run traces.' }
      }

      if (!(await isAgentAccessibleToActor(context.prisma, actor, parsedAgentId))) {
        return { code: 'AGENT_NOT_FOUND', error: 'Agent not found.' }
      }

      const days = typeof input.days === 'number' ? Math.max(1, Math.min(Math.floor(input.days), 30)) : 14
      const limit = typeof input.limit === 'number' ? Math.max(1, Math.min(Math.floor(input.limit), 40)) : 20
      const sinceDate = new Date(Date.now() - days * 86_400_000)

      let sinceIso = typeof input.sinceIso === 'string' && input.sinceIso.trim() ? input.sinceIso.trim() : null
      const pool = context.memoryPool ?? context.messageMemoryCaptureConfig?.pool ?? null
      if (!sinceIso && pool) {
        sinceIso = await latestEligibleCorrectionCreatedAt(
          {
            agentId: parsedAgentId,
            organizationId,
            projectId: project.id,
            teamId: effectiveTeamId,
          },
          pool,
        )
      }

      const baseWhere = {
        agentId: parsedAgentId,
        status: { in: [...TERMINAL_RUN_STATUSES] },
        thread: {
          channel: {
            deletedAt: null,
            dmKey: null,
            organizationId,
            project: { teamId: effectiveTeamId },
            projectId: project.id,
            visibility: 'public' as const,
          },
        },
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
      const destination = { channelId: null, isSharedProjectChannel: true, projectId: project.id }
      const admittedRuns = boundedRuns.filter((run) => isRetroRunAdmissibleForChannel(run, destination))

      let truncatedToolCallRuns = 0
      const traceRuns: RetroTraceRun[] = admittedRuns.map((run) => {
        const truncatedCalls = run.toolCalls.length > MAX_TOOL_CALLS_PER_RUN
        if (truncatedCalls) truncatedToolCallRuns += 1
        return {
          createdAt: run.createdAt,
          id: run.id,
          status: run.status,
          ticketWorkId: run.ticketWorkId,
          toolCalls: truncatedCalls ? run.toolCalls.slice(0, MAX_TOOL_CALLS_PER_RUN) : run.toolCalls,
        }
      })

      return {
        agentId: parsedAgentId,
        days,
        excludedRestrictedRuns: boundedRuns.length - admittedRuns.length,
        projectId: project.id,
        scope: 'project_public_runs' as const,
        truncatedRuns,
        truncatedToolCallRuns,
        ...summarizeRetroRunTraces(traceRuns, sinceIso),
      }
    },
  },
]
