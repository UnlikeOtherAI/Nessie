import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { projectContentReadLevel } from '@nessie/runtime'
import {
  isAdminActor,
  PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT,
  ProjectAutonomousDriveModeSchema,
  ProjectAutonomousDriveSummarySchema,
  ScheduledTriggerLaunchOriginSchema,
} from '@nessie/schemas'
import {
  canActorEditProjectBoards,
  listProjectAutonomousDrivesForProject,
  projectDriveAgentWhere,
  projectInTeamWhere,
  readProjectAutonomousDrive,
  setProjectAutonomousDrive,
} from '@nessie/team-admin'
import { z } from 'zod'

import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const projectIdSchema = z.string().uuid().describe('A project id from nessie_project_list.')
const agentIdSchema = z.string().uuid().describe('An agent id from nessie_agent_list.')

const loadReadableProject = async (context: McpToolContext, id: string) => {
  const actor = context.actorContext
  const teamId = selectedTeamIdOf(actor.tenant)
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const isOrgAdmin = isAdminActor(actor)

  const project = await context.prisma.project.findFirst({
    where: {
      channelRoot: false,
      deletedAt: null,
      archivedAt: null,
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
  if (!project) return { error: 'Project not found.', code: 'PROJECT_NOT_FOUND' } as const

  const access = projectContentReadLevel({
    visibility: project.visibility,
    isMember: project.members.length > 0,
    isOrganizationAdmin: isOrgAdmin,
  })
  if (access !== 'full') {
    return { error: 'Project access denied.', code: 'PROJECT_ACCESS_DENIED' } as const
  }

  return {
    viewer: { teamId, userId, uoaMembershipVerified: Boolean(actor.actionContext.uoaIdentity) },
    effectiveTeamId: project.teamId ?? (isSelectedTeam(teamId) ? teamId : null),
    organizationId,
    project,
    userId,
  } as const
}

export const projectAutonomousDriveTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_project_autonomous_drive_get',
    title: 'Read project autonomous drive',
    description: 'Read autonomous backlog pickup drive settings, effective parallel ticket cap, '
      + 'active ticket counts, unblocked backlog and followUp counts for each agent. These flag In progress '
      + 'without live ticket work and Done with unchecked ordinary Evals. Live criteria use separate proof. '
      + 'followUp.reviewQuestionTaskIds gives up to five active Review tickets waiting for an answer, oldest first. '
      + 'Follow nextCursor in nessie_task_comment_list to the last page before acting. '
      + 'The counts do not establish test failure.',
    effect: 'read',
    requiredScope: 'boards_read',
    inputSchema: {
      projectId: projectIdSchema,
      agentId: agentIdSchema.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const loaded = await loadReadableProject(context, projectIdSchema.parse(input.projectId))
      if ('error' in loaded) return loaded
      const agentId = input.agentId ? agentIdSchema.parse(input.agentId) : undefined
      if (agentId) {
        const item = await readProjectAutonomousDrive(context.prisma, {
          viewer: loaded.viewer,
          organizationId: loaded.organizationId,
          projectId: loaded.project.id,
          agentId,
        })
        return { drives: item ? [ProjectAutonomousDriveSummarySchema.parse(item)] : [] }
      }
      const items = await listProjectAutonomousDrivesForProject(context.prisma, {
        viewer: loaded.viewer,
        organizationId: loaded.organizationId,
        projectId: loaded.project.id,
      })
      return { drives: items.map((item) => ProjectAutonomousDriveSummarySchema.parse(item)) }
    },
  },
  {
    name: 'nessie_project_autonomous_drive_set',
    title: 'Set project autonomous drive',
    description: 'Throttle, pause, or bump up an agent\'s autonomous unblocked backlog pickup drive on a project '
      + '(mode: off | steady | high | max, optional maxParallel 0-16, optional note). Requires board edit permission.',
    effect: 'write',
    requiredScope: 'boards_write',
    inputSchema: {
      projectId: projectIdSchema,
      agentId: agentIdSchema,
      mode: ProjectAutonomousDriveModeSchema.describe('off (0), steady (2), high (4), or max (8).'),
      maxParallel: z.number().int().min(0).max(PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT)
        .nullable().optional().describe('Optional explicit parallel cap override (0-16).'),
      note: z.string().trim().max(400).nullable().optional().describe('Optional pacing note.'),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const loaded = await loadReadableProject(context, projectIdSchema.parse(input.projectId))
      if ('error' in loaded) return loaded
      if (!loaded.effectiveTeamId) return { error: 'A team must be selected.', code: 'TEAM_REQUIRED' }

      const canEdit = await canActorEditProjectBoards(context.prisma, context.actorContext, loaded.project.id)
      if (!canEdit) return { error: 'Board edit permission is required.', code: 'PROJECT_BOARD_EDIT_REQUIRED' }

      const agentId = agentIdSchema.parse(input.agentId)
      const agent = await context.prisma.agent.findFirst({
        where: { id: agentId, ...projectDriveAgentWhere(loaded.organizationId, loaded.viewer) },
        select: { id: true },
      })
      if (!agent) return { error: 'Agent not found.', code: 'AGENT_NOT_FOUND' }

      const mode = ProjectAutonomousDriveModeSchema.parse(input.mode)
      const maxParallel = input.maxParallel === undefined
        ? undefined
        : input.maxParallel === null
          ? null
          : z.number().int().min(0).max(PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT).parse(input.maxParallel)
      const note = input.note === undefined
        ? undefined
        : input.note === null
          ? null
          : z.string().trim().max(400).parse(input.note)

      const uoa = context.actorContext.actionContext.uoaIdentity
      const parsedOrigin = ScheduledTriggerLaunchOriginSchema.safeParse({
        organizationId: loaded.organizationId,
        teamId: loaded.effectiveTeamId,
        userId: loaded.userId,
        projectId: loaded.project.id,
        ...(uoa ? {
          uoaIdentity: {
            subject: uoa.subject,
            organizationId: uoa.organizationId,
            teamId: uoa.teamId,
            tokenVersion: uoa.tokenVersion,
            ...(uoa.assuranceCredentialId ? { assuranceCredentialId: uoa.assuranceCredentialId } : {}),
          },
        } : {}),
      })

      const summary = await setProjectAutonomousDrive(context.prisma, {
        organizationId: loaded.organizationId,
        teamId: loaded.effectiveTeamId,
        projectId: loaded.project.id,
        agentId: agent.id,
        mode,
        ...(maxParallel !== undefined ? { maxParallel } : {}),
        ...(note !== undefined ? { note } : {}),
        authorizedByUserId: loaded.userId,
        uoaMembershipVerified: loaded.viewer.uoaMembershipVerified,
        authorizedByOrigin: parsedOrigin.success ? parsedOrigin.data : undefined,
      })
      return ProjectAutonomousDriveSummarySchema.parse(summary)
    },
  },
]
