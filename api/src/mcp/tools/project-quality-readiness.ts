import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { projectContentReadLevel } from '@nessie/runtime'
import {
  isAdminActor,
  ProjectCorrectionActionBodySchema,
  ProjectQualityReadinessSchema,
  UpdateProjectQualityReadinessBodySchema,
} from '@nessie/schemas'
import { canModifyProject, projectInTeamWhere } from '@nessie/team-admin'
import { z } from 'zod'

import { resolveProjectCorrection } from '../../services/project-correction-actions.js'
import {
  readProjectQualityReadiness,
  updateProjectQualityPreferences,
} from '../../services/project-quality-readiness.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const projectId = z.string().uuid().describe('A project id from nessie_project_list.')
const thoughtId = z.string().uuid().describe('A regressed correction id from nessie_project_quality_readiness_get.')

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
      id,
      organizationId,
      AND: [projectInTeamWhere(teamId, userId)],
    },
    select: {
      id: true,
      teamId: true,
      visibility: true,
      liveVerificationTarget: true,
      liveVerificationTargetRevision: true,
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
    effectiveTeamId: project.teamId ?? (isSelectedTeam(teamId) ? teamId : null),
    isOrgAdmin,
    organizationId,
    project,
    teamId,
    userId,
  } as const
}

export const projectQualityReadinessTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_project_quality_readiness_get',
    title: 'Read project quality readiness and signals',
    description:
      'Read a software project’s trackability checks (bug tracking, crash reporting, server monitoring, '
      + 'analytics/demand, live verification, development.md) and live Overview operational signals '
      + '(needs action, engineering pulse, incoming pressure, regressed corrections). needsAction includes every '
      + 'ticket In progress that is not moving (stuck_ticket) with its reason and since when. project_brief is the '
      + 'project interview’s own check, and kickoff names the agent and channel that can run it for this person.',
    effect: 'read',
    requiredScope: 'boards_read',
    inputSchema: { projectId },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const loaded = await loadReadableProject(context, projectId.parse(input.projectId))
      if ('error' in loaded) return loaded

      const canManage = await canModifyProject(
        context.prisma,
        {
          isOrganizationAdmin: loaded.isOrgAdmin,
          organizationId: loaded.organizationId,
          teamId: loaded.teamId,
          userId: loaded.userId,
        },
        loaded.project.id,
      )
      const readiness = await readProjectQualityReadiness(context.prisma, {
        actorContext: context.actorContext,
        canManage,
        liveVerificationTarget: loaded.project.liveVerificationTarget,
        liveVerificationTargetRevision: loaded.project.liveVerificationTargetRevision,
        organizationId: loaded.organizationId,
        projectId: loaded.project.id,
        teamId: loaded.effectiveTeamId,
      })
      return ProjectQualityReadinessSchema.parse(readiness)
    },
  },
  {
    name: 'nessie_project_quality_readiness_update',
    title: 'Update project quality readiness checks',
    description:
      'Dismiss or restore software quality trackability checks on a project Overview, or enable/hide '
      + 'quality readiness for that project. Requires project modification permission.',
    effect: 'write',
    requiredScope: 'boards_write',
    inputSchema: {
      projectId,
      ...UpdateProjectQualityReadinessBodySchema.innerType().shape,
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const { projectId: rawProjectId, ...patchInput } = input
      const id = projectId.parse(rawProjectId)
      const patch = UpdateProjectQualityReadinessBodySchema.parse(patchInput)
      const loaded = await loadReadableProject(context, id)
      if ('error' in loaded) return loaded

      const allowed = await canModifyProject(
        context.prisma,
        {
          isOrganizationAdmin: loaded.isOrgAdmin,
          organizationId: loaded.organizationId,
          teamId: loaded.teamId,
          userId: loaded.userId,
        },
        loaded.project.id,
      )
      if (!allowed) {
        return { code: 'FORBIDDEN', error: 'You do not have permission to change this project’s quality checks.' }
      }
      if (!isSelectedTeam(loaded.effectiveTeamId)) {
        return { code: 'TEAM_REQUIRED', error: 'Select a team before changing project quality checks.' }
      }

      await updateProjectQualityPreferences(context.prisma, {
        organizationId: loaded.organizationId,
        patch,
        projectId: loaded.project.id,
        teamId: loaded.effectiveTeamId,
        updatedByUserId: loaded.userId,
      })
      const readiness = await readProjectQualityReadiness(context.prisma, {
        actorContext: context.actorContext,
        canManage: true,
        liveVerificationTarget: loaded.project.liveVerificationTarget,
        liveVerificationTargetRevision: loaded.project.liveVerificationTargetRevision,
        organizationId: loaded.organizationId,
        projectId: loaded.project.id,
        teamId: loaded.effectiveTeamId,
      })
      return ProjectQualityReadinessSchema.parse(readiness)
    },
  },
  {
    name: 'nessie_project_correction_resolve',
    title: 'Resolve a regressed project correction',
    description:
      'Mark a regressed project correction as kept or retire it from the Project Overview card. '
      + 'Atomically checks the rule is still regressed and returns the refreshed readiness snapshot.',
    effect: 'write',
    requiredScope: 'boards_write',
    inputSchema: {
      projectId,
      thoughtId,
      ...ProjectCorrectionActionBodySchema.shape,
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const { projectId: rawProjectId, thoughtId: rawThoughtId, ...bodyInput } = input
      const id = projectId.parse(rawProjectId)
      const correctionId = thoughtId.parse(rawThoughtId)
      const body = ProjectCorrectionActionBodySchema.parse(bodyInput)
      const loaded = await loadReadableProject(context, id)
      if ('error' in loaded) return loaded

      const allowed = await canModifyProject(
        context.prisma,
        {
          isOrganizationAdmin: loaded.isOrgAdmin,
          organizationId: loaded.organizationId,
          teamId: loaded.teamId,
          userId: loaded.userId,
        },
        loaded.project.id,
      )
      if (!allowed) {
        return { code: 'FORBIDDEN', error: 'You do not have permission to resolve this project’s corrections.' }
      }
      if (!isSelectedTeam(loaded.effectiveTeamId)) {
        return { code: 'TEAM_REQUIRED', error: 'Select a team before updating project corrections.' }
      }

      const outcome = await resolveProjectCorrection(context.prisma, {
        action: body.action,
        actorUserId: loaded.userId,
        notes: body.notes,
        organizationId: loaded.organizationId,
        projectId: loaded.project.id,
        teamId: loaded.effectiveTeamId,
        thoughtId: correctionId,
      })
      if (outcome === 'not_found') {
        return { code: 'CORRECTION_NOT_FOUND', error: 'Active project correction not found.' }
      }
      if (outcome === 'stale') {
        return { code: 'CORRECTION_ALREADY_RESOLVED', error: 'This correction was already resolved or retired.' }
      }

      const readiness = await readProjectQualityReadiness(context.prisma, {
        actorContext: context.actorContext,
        canManage: true,
        liveVerificationTarget: loaded.project.liveVerificationTarget,
        liveVerificationTargetRevision: loaded.project.liveVerificationTargetRevision,
        organizationId: loaded.organizationId,
        projectId: loaded.project.id,
        teamId: loaded.effectiveTeamId,
      })
      return ProjectQualityReadinessSchema.parse(readiness)
    },
  },
]
