import type { FastifyInstance } from 'fastify'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { projectContentReadLevel } from '@nessie/runtime'
import {
  isAdminActor,
  ProjectAutonomousDriveSetBodySchema,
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

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
import type { RouteDeps } from './types.js'

const QuerySchema = z.object({
  agentId: z.string().uuid().optional(),
})

export const registerProjectAutonomousDriveRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext } = deps

  app.get('/api/v1/tasks/projects/:projectId/autonomous-drive', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    const query = QuerySchema.safeParse(request.query)
    if (!query.success) {
      sendApiError(reply, 400, 'INVALID_QUERY', 'Invalid query parameters')
      return reply
    }

    const teamId = selectedTeamIdOf(actorContext.tenant)
    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const isOrgAdmin = isAdminActor(actorContext)

    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        archivedAt: null,
        id: projectId,
        organizationId,
        AND: [projectInTeamWhere(teamId, userId)],
      },
      select: {
        id: true,
        visibility: true,
        members: { where: { userId }, select: { userId: true }, take: 1 },
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const access = projectContentReadLevel({
      visibility: project.visibility,
      isMember: project.members.length > 0,
      isOrganizationAdmin: isOrgAdmin,
    })
    if (access !== 'full') {
      sendApiError(reply, project.visibility === 'protected' ? 404 : 403, 'PROJECT_ACCESS_DENIED', 'Project access denied')
      return reply
    }

    const viewer = { teamId, userId, uoaMembershipVerified: Boolean(actorContext.actionContext.uoaIdentity) }
    if (query.data.agentId) {
      const item = await readProjectAutonomousDrive(prisma, {
        organizationId,
        projectId: project.id,
        agentId: query.data.agentId,
        viewer,
      })
      return createApiResponse({
        drives: item ? [ProjectAutonomousDriveSummarySchema.parse(item)] : [],
      })
    }

    const items = await listProjectAutonomousDrivesForProject(prisma, {
      viewer,
      organizationId,
      projectId: project.id,
    })
    return createApiResponse({
      drives: items.map((item) => ProjectAutonomousDriveSummarySchema.parse(item)),
    })
  })

  app.put('/api/v1/tasks/projects/:projectId/autonomous-drive', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    const body = parseInput(ProjectAutonomousDriveSetBodySchema, request.body, reply)
    if (!body) return reply

    const teamId = selectedTeamIdOf(actorContext.tenant)
    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId

    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        archivedAt: null,
        id: projectId,
        organizationId,
        AND: [projectInTeamWhere(teamId, userId)],
      },
      select: { id: true, teamId: true },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const canEdit = await canActorEditProjectBoards(prisma, actorContext, project.id)
    if (!canEdit) {
      sendApiError(reply, 403, 'PROJECT_BOARD_EDIT_REQUIRED', 'Board edit permission is required')
      return reply
    }

    const effectiveTeamId = project.teamId ?? (isSelectedTeam(teamId) ? teamId : null)
    if (!effectiveTeamId) {
      sendApiError(reply, 400, 'TEAM_REQUIRED', 'A team must be selected')
      return reply
    }

    const viewer = { teamId, userId, uoaMembershipVerified: Boolean(actorContext.actionContext.uoaIdentity) }
    const agent = await prisma.agent.findFirst({
      where: { id: body.agentId, ...projectDriveAgentWhere(organizationId, viewer) },
      select: { id: true },
    })
    if (!agent) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const uoa = actorContext.actionContext.uoaIdentity
    const parsedOrigin = ScheduledTriggerLaunchOriginSchema.safeParse({
      organizationId,
      teamId: effectiveTeamId,
      userId,
      projectId: project.id,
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

    const summary = await setProjectAutonomousDrive(prisma, {
      organizationId,
      teamId: effectiveTeamId,
      projectId: project.id,
      agentId: agent.id,
      mode: body.mode,
      ...(body.maxParallel !== undefined ? { maxParallel: body.maxParallel } : {}),
      ...(body.note !== undefined ? { note: body.note } : {}),
      authorizedByUserId: userId,
      uoaMembershipVerified: viewer.uoaMembershipVerified,
      authorizedByOrigin: parsedOrigin.success ? parsedOrigin.data : undefined,
    })

    return createApiResponse(ProjectAutonomousDriveSummarySchema.parse(summary))
  })
}
