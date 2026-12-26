import type { FastifyInstance } from 'fastify'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { projectContentReadLevel } from '@nessie/runtime'
import {
  isAdminActor,
  ProjectCorrectionActionBodySchema,
  ProjectQualityReadinessSchema,
  UpdateProjectQualityReadinessBodySchema,
} from '@nessie/schemas'
import { canModifyProject, projectInTeamWhere } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
import { resolveProjectCorrection } from '../services/project-correction-actions.js'
import {
  readProjectQualityReadiness,
  updateProjectQualityPreferences,
} from '../services/project-quality-readiness.js'
import type { RouteDeps } from './types.js'

export const registerProjectQualityReadinessRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireProjectModifier } = deps

  app.get('/api/v1/tasks/projects/:projectId/quality-readiness', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    const teamId = selectedTeamIdOf(actorContext.tenant)
    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const isOrgAdmin = isAdminActor(actorContext)

    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        id: projectId,
        organizationId,
        AND: [projectInTeamWhere(teamId, userId)],
      },
      select: {
        id: true,
        isSecurityProject: true,
        teamId: true,
        visibility: true,
        liveVerificationTarget: true,
        liveVerificationTargetRevision: true,
        members: { where: { userId }, select: { userId: true }, take: 1 },
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const isMember = project.members.length > 0
    const effectiveOrgAdmin = project.isSecurityProject ? false : isOrgAdmin
    const access = projectContentReadLevel({
      visibility: project.visibility,
      isMember,
      isOrganizationAdmin: effectiveOrgAdmin,
    })
    if (access !== 'full') {
      sendApiError(
        reply,
        project.visibility === 'protected' || project.isSecurityProject ? 404 : 403,
        'PROJECT_ACCESS_DENIED',
        'Project access denied',
      )
      return reply
    }

    const effectiveTeamId = project.teamId ?? (isSelectedTeam(teamId) ? teamId : null)
    const canManage = await canModifyProject(
      prisma,
      { isOrganizationAdmin: effectiveOrgAdmin, organizationId, teamId, userId },
      project.id,
    )
    const readiness = await readProjectQualityReadiness(prisma, {
      actorContext,
      organizationId,
      teamId: effectiveTeamId,
      projectId: project.id,
      liveVerificationTarget: project.liveVerificationTarget,
      liveVerificationTargetRevision: project.liveVerificationTargetRevision,
      canManage,
    })
    return createApiResponse(ProjectQualityReadinessSchema.parse(readiness))
  })

  app.put('/api/v1/tasks/projects/:projectId/quality-readiness', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(UpdateProjectQualityReadinessBodySchema, request.body ?? {}, reply)
    if (!body) return reply

    const allowed = await requireProjectModifier(actorContext, projectId, reply)
    if (!allowed) return reply

    const teamId = selectedTeamIdOf(actorContext.tenant)
    const organizationId = actorContext.tenant.organizationId
    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        id: projectId,
        organizationId,
        AND: [projectInTeamWhere(teamId, actorContext.actor.actorId)],
      },
      select: {
        id: true,
        teamId: true,
        liveVerificationTarget: true,
        liveVerificationTargetRevision: true,
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const effectiveTeamId = project.teamId ?? (isSelectedTeam(teamId) ? teamId : null)
    if (!isSelectedTeam(effectiveTeamId)) {
      sendApiError(reply, 400, 'TEAM_REQUIRED', 'Select a team before changing project quality checks.')
      return reply
    }

    await updateProjectQualityPreferences(prisma, {
      organizationId,
      teamId: effectiveTeamId,
      projectId: project.id,
      updatedByUserId: actorContext.actor.actorId,
      patch: body,
    })

    const readiness = await readProjectQualityReadiness(prisma, {
      actorContext,
      organizationId,
      teamId: effectiveTeamId,
      projectId: project.id,
      liveVerificationTarget: project.liveVerificationTarget,
      liveVerificationTargetRevision: project.liveVerificationTargetRevision,
      canManage: true,
    })
    return createApiResponse(ProjectQualityReadinessSchema.parse(readiness))
  })

  app.post('/api/v1/tasks/projects/:projectId/corrections/:thoughtId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId, thoughtId } = routeParams(request.params, 'projectId', 'thoughtId')
    const body = parseInput(ProjectCorrectionActionBodySchema, request.body ?? {}, reply)
    if (!body) return reply

    const allowed = await requireProjectModifier(actorContext, projectId, reply)
    if (!allowed) return reply

    const teamId = selectedTeamIdOf(actorContext.tenant)
    const organizationId = actorContext.tenant.organizationId
    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        id: projectId,
        organizationId,
        AND: [projectInTeamWhere(teamId, actorContext.actor.actorId)],
      },
      select: {
        id: true,
        teamId: true,
        liveVerificationTarget: true,
        liveVerificationTargetRevision: true,
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const effectiveTeamId = project.teamId ?? (isSelectedTeam(teamId) ? teamId : null)
    if (!isSelectedTeam(effectiveTeamId)) {
      sendApiError(reply, 400, 'TEAM_REQUIRED', 'Select a team before updating project corrections.')
      return reply
    }

    const outcome = await resolveProjectCorrection(prisma, {
      action: body.action,
      actorUserId: actorContext.actor.actorId,
      notes: body.notes,
      organizationId,
      projectId: project.id,
      teamId: effectiveTeamId,
      thoughtId,
    })
    if (outcome === 'not_found') {
      sendApiError(reply, 404, 'CORRECTION_NOT_FOUND', 'Active project correction not found')
      return reply
    }
    if (outcome === 'stale') {
      sendApiError(reply, 409, 'CORRECTION_ALREADY_RESOLVED', 'This correction was already resolved or retired')
      return reply
    }

    const readiness = await readProjectQualityReadiness(prisma, {
      actorContext,
      organizationId,
      teamId: effectiveTeamId,
      projectId: project.id,
      liveVerificationTarget: project.liveVerificationTarget,
      liveVerificationTargetRevision: project.liveVerificationTargetRevision,
      canManage: true,
    })
    return createApiResponse(ProjectQualityReadinessSchema.parse(readiness))
  })
}
