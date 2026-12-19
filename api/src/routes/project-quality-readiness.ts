import type { FastifyInstance } from 'fastify'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { projectContentReadLevel } from '@nessie/runtime'
import {
  isAdminActor,
  ProjectQualityReadinessSchema,
  UpdateProjectQualityReadinessBodySchema,
} from '@nessie/schemas'
import { projectInTeamWhere } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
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
        teamId: true,
        visibility: true,
        liveVerificationTarget: true,
        members: { where: { userId }, select: { userId: true }, take: 1 },
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const isMember = project.members.length > 0
    const access = projectContentReadLevel({
      visibility: project.visibility,
      isMember,
      isOrganizationAdmin: isOrgAdmin,
    })
    if (access !== 'full') {
      sendApiError(reply, project.visibility === 'protected' ? 404 : 403, 'PROJECT_ACCESS_DENIED', 'Project access denied')
      return reply
    }

    const effectiveTeamId = isSelectedTeam(teamId) ? teamId : project.teamId
    const readiness = await readProjectQualityReadiness(prisma, {
      organizationId,
      teamId: effectiveTeamId,
      projectId: project.id,
      userId,
      liveVerificationTarget: project.liveVerificationTarget,
      canManage: isMember || isOrgAdmin,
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
      select: { id: true, teamId: true, liveVerificationTarget: true },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const effectiveTeamId = isSelectedTeam(teamId) ? teamId : project.teamId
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
      organizationId,
      teamId: effectiveTeamId,
      projectId: project.id,
      userId: actorContext.actor.actorId,
      liveVerificationTarget: project.liveVerificationTarget,
      canManage: true,
    })
    return createApiResponse(ProjectQualityReadinessSchema.parse(readiness))
  })
}
