import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import {
  listActiveCorrections,
  recordCorrection,
  recordCorrectionVerification,
  retireCorrection,
} from '@nessie/memory'
import { isAgentAccessibleToActor, projectContentReadLevel } from '@nessie/runtime'
import { isAdminActor } from '@nessie/schemas'
import { canModifyProject, projectInTeamWhere } from '@nessie/team-admin'
import { z } from 'zod'

import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const projectId = z.string().uuid().describe('A project id from nessie_project_list.')
const thoughtId = z.string().uuid().describe('A correction id from nessie_corrections_list.')
const agentId = z.string().uuid().describe('Optional agent id to include agent-private corrections.')
const scopeSchema = z.enum(['project', 'team'])
const verdictSchema = z.enum(['kept', 'recurred'])

const MEMORY_POOL_UNAVAILABLE = {
  code: 'CORRECTIONS_UNAVAILABLE',
  error: 'Remembered corrections are unavailable on this deployment right now.',
} as const

const poolOf = (context: McpToolContext) =>
  context.memoryPool ?? context.messageMemoryCaptureConfig?.pool ?? null

const verifyProjectAccess = async (
  context: McpToolContext,
  id: string,
  requireModify: boolean,
): Promise<{ effectiveTeamId: string } | { code: string; error: string }> => {
  const actor = context.actorContext
  const teamId = selectedTeamIdOf(actor.tenant)
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const isOrgAdmin = isAdminActor(actor)

  const project = await context.prisma.project.findFirst({
    where: {
      channelRoot: false,
      deletedAt: null,
      id,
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
    return { code: 'TEAM_REQUIRED', error: 'Select a team before working with corrections.' }
  }

  if (requireModify) {
    const allowed = await canModifyProject(
      context.prisma,
      { isOrganizationAdmin: isOrgAdmin, organizationId, teamId, userId },
      project.id,
    )
    if (!allowed) {
      return { code: 'FORBIDDEN', error: 'You do not have permission to change corrections in this project.' }
    }
  }
  return { effectiveTeamId }
}

const mutationScopeFor = async (
  context: McpToolContext,
  rawProjectId: string | undefined,
): Promise<
  | { includeTeamScope: boolean; projectId: string | null; teamId: string }
  | { code: string; error: string }
> => {
  if (rawProjectId) {
    const checked = await verifyProjectAccess(context, rawProjectId, true)
    if ('error' in checked) return checked
    return { includeTeamScope: false, projectId: rawProjectId, teamId: checked.effectiveTeamId }
  }
  const teamId = selectedTeamIdOf(context.actorContext.tenant)
  if (!isSelectedTeam(teamId)) {
    return { code: 'TEAM_REQUIRED', error: 'Select a team before changing team-wide corrections.' }
  }
  if (!isAdminActor(context.actorContext)) {
    return { code: 'FORBIDDEN', error: 'Changing team-wide corrections requires organisation admin permission.' }
  }
  return { includeTeamScope: true, projectId: null, teamId }
}

export const projectCorrectionTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_corrections_list',
    title: 'List remembered engineering corrections',
    description:
      'List active, verified, and regressed engineering corrections for the selected team and optional '
      + 'project. Regressed and project-scoped rules are returned first.',
    effect: 'read',
    requiredScope: 'boards_read',
    inputSchema: {
      agentId: agentId.optional(),
      includeTeamScope: z.boolean().optional().describe('Include team-wide corrections alongside project rules (default true).'),
      limit: z.number().int().min(1).max(20).optional(),
      projectId: projectId.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const pool = poolOf(context)
      if (!pool) return MEMORY_POOL_UNAVAILABLE

      const actor = context.actorContext
      const selectedTeam = selectedTeamIdOf(actor.tenant)
      const parsedProjectId = typeof input.projectId === 'string' ? projectId.parse(input.projectId) : null
      const parsedAgentId = typeof input.agentId === 'string' ? agentId.parse(input.agentId) : null
      const includeTeamScope = input.includeTeamScope !== false

      let effectiveTeamId = isSelectedTeam(selectedTeam) ? selectedTeam : null
      if (parsedProjectId) {
        const checked = await verifyProjectAccess(context, parsedProjectId, false)
        if ('error' in checked) return checked
        effectiveTeamId = checked.effectiveTeamId
      }
      if (!isSelectedTeam(effectiveTeamId)) {
        return { code: 'TEAM_REQUIRED', error: 'Select a team before listing corrections.' }
      }
      if (!includeTeamScope && !parsedProjectId) {
        return { code: 'PROJECT_REQUIRED', error: 'Pass projectId when includeTeamScope is false.' }
      }
      if (parsedAgentId && !(await isAgentAccessibleToActor(context.prisma, actor, parsedAgentId))) {
        return { code: 'AGENT_NOT_FOUND', error: 'Agent not found.' }
      }

      const limit = typeof input.limit === 'number' ? Math.max(1, Math.min(Math.floor(input.limit), 20)) : 20
      const corrections = await listActiveCorrections(
        {
          agentId: parsedAgentId,
          includeTeamScope,
          limit,
          organizationId: actor.tenant.organizationId,
          projectId: parsedProjectId,
          teamId: effectiveTeamId,
        },
        pool,
      )
      return { corrections, count: corrections.length }
    },
  },
  {
    name: 'nessie_correction_record',
    title: 'Record an engineering correction',
    description:
      'Store a durable project- or team-scoped engineering correction so future sessions and coding runs '
      + 'do not repeat the same mistake. Project scope requires project modify access; team scope requires admin.',
    effect: 'write',
    requiredScope: 'boards_write',
    inputSchema: {
      projectId: projectId.optional(),
      reason: z.string().trim().min(1).max(600).optional(),
      rule: z.string().trim().min(1).max(600).describe('Short imperative rule stating what to do instead.'),
      scope: scopeSchema.describe('Whether the rule applies to one `project` or the whole `team`.'),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const pool = poolOf(context)
      if (!pool) return MEMORY_POOL_UNAVAILABLE

      const scope = scopeSchema.parse(input.scope)
      const rule = z.string().trim().min(1).max(600).parse(input.rule)
      const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim() : undefined
      const parsedProjectId = typeof input.projectId === 'string' ? projectId.parse(input.projectId) : undefined

      if (scope === 'project' && !parsedProjectId) {
        return { code: 'PROJECT_REQUIRED', error: 'Project-scoped corrections require projectId.' }
      }
      const checked = await mutationScopeFor(context, scope === 'project' ? parsedProjectId : undefined)
      if ('error' in checked) return checked

      const actor = context.actorContext
      const result = await recordCorrection(
        {
          actorId: actor.actor.actorId,
          actorType: 'user',
          organizationId: actor.tenant.organizationId,
          projectId: scope === 'project' ? checked.projectId : null,
          reason,
          rule,
          scope,
          teamId: checked.teamId,
          userId: actor.actor.actorId,
        },
        pool,
      )
      return result
    },
  },
  {
    name: 'nessie_correction_verify',
    title: 'Verify a remembered correction',
    description:
      'Record whether an active correction was kept (advances cleanStreak; graduates to verified at 3) or '
      + 'recurred (marks regressed and surfaces on Project Overview). Pass projectId for project rules.',
    effect: 'write',
    requiredScope: 'boards_write',
    inputSchema: {
      notes: z.string().trim().min(1).max(600).optional(),
      projectId: projectId.optional(),
      thoughtId,
      verdict: verdictSchema,
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const pool = poolOf(context)
      if (!pool) return MEMORY_POOL_UNAVAILABLE

      const id = thoughtId.parse(input.thoughtId)
      const verdict = verdictSchema.parse(input.verdict)
      const notes = typeof input.notes === 'string' && input.notes.trim() ? input.notes.trim() : undefined
      const parsedProjectId = typeof input.projectId === 'string' ? projectId.parse(input.projectId) : undefined
      const checked = await mutationScopeFor(context, parsedProjectId)
      if ('error' in checked) return checked

      try {
        const correction = await recordCorrectionVerification(
          {
            actorId: context.actorContext.actor.actorId,
            actorType: 'user',
            includeTeamScope: checked.includeTeamScope,
            notes,
            organizationId: context.actorContext.tenant.organizationId,
            projectId: checked.projectId,
            teamId: checked.teamId,
            thoughtId: id,
            verdict,
          },
          pool,
        )
        return { correction }
      } catch (error) {
        return {
          code: 'CORRECTION_NOT_FOUND',
          error: error instanceof Error ? error.message : 'Active correction not found in this scope.',
        }
      }
    },
  },
  {
    name: 'nessie_correction_retire',
    title: 'Retire a remembered correction',
    description:
      'Retire and soft-delete an obsolete or graduated correction so stale rules do not accumulate in '
      + 'project or team memory. Pass projectId for project rules; omit for team-wide rules (admin only).',
    effect: 'delete',
    requiredScope: 'boards_write',
    inputSchema: {
      projectId: projectId.optional(),
      reason: z.string().trim().min(1).max(600).optional(),
      thoughtId,
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const pool = poolOf(context)
      if (!pool) return MEMORY_POOL_UNAVAILABLE

      const id = thoughtId.parse(input.thoughtId)
      const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim() : undefined
      const parsedProjectId = typeof input.projectId === 'string' ? projectId.parse(input.projectId) : undefined
      const checked = await mutationScopeFor(context, parsedProjectId)
      if ('error' in checked) return checked

      try {
        const correction = await retireCorrection(
          {
            actorId: context.actorContext.actor.actorId,
            actorType: 'user',
            includeTeamScope: checked.includeTeamScope,
            organizationId: context.actorContext.tenant.organizationId,
            projectId: checked.projectId,
            reason,
            teamId: checked.teamId,
            thoughtId: id,
          },
          pool,
        )
        return { correction, retired: true }
      } catch (error) {
        return {
          code: 'CORRECTION_NOT_FOUND',
          error: error instanceof Error ? error.message : 'Active correction not found in this scope.',
        }
      }
    },
  },
]
