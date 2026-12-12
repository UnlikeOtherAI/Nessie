import type { FastifyInstance } from 'fastify'
import { canUseTeamSection, selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, MeResponseSchema, UpdateNavigationSectionsSchema } from '@nessie/schemas'
import { listProjectsForUser } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { buildMeResponse } from '../services/auth.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import type { RouteDeps } from './types.js'

export const registerNavigationSectionRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.patch('/api/auth/me/navigation-sections', async (request, reply) => {
    const state = request.authenticatedState ?? await deps.authenticateRequest(request, reply)
    if (!state) return reply
    const body = parseInput(UpdateNavigationSectionsSchema, request.body, reply)
    if (!body) return reply
    const actor = state.actorContext
    const teamId = selectedTeamIdOf(actor.tenant)
    if (body.teamId !== teamId) {
      sendApiError(reply, 409, 'TEAM_CHANGED', 'Select this team again before changing its navigation.')
      return reply
    }
    const shortcuts = body.order.filter(id => id.startsWith('project:')).map(id => id.slice(8))
    if (shortcuts.length) {
      if (!await canUseTeamSection(deps.prisma, actor, 'projects')) {
        sendApiError(reply, 403, 'TEAM_SECTION_DENIED', 'Projects are unavailable in this team.')
        return reply
      }
      const projects = await listProjectsForUser(deps.prisma, {
        isOrganizationAdmin: isAdminActor(actor), organizationId: actor.tenant.organizationId,
        teamId, userId: actor.actor.actorId,
      })
      const available = new Set(projects.filter(project => !project.archivedAt).map(project => String(project.id)))
      if (shortcuts.some(id => !available.has(id))) {
        sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'A project is no longer available in this team.')
        return reply
      }
    }
    // Merge inside PostgreSQL, using the current row, so a save from another
    // device/team cannot overwrite a sibling team's order or another preference.
    await deps.prisma.$executeRaw`
      UPDATE "users" SET "preferences" = jsonb_set(
        COALESCE("preferences", '{}'::jsonb), '{navigationSections}',
        COALESCE("preferences"->'navigationSections', '{}'::jsonb)
          || jsonb_build_object(${teamId}::text, ${JSON.stringify(body.order)}::jsonb)
      ), "updated_at" = NOW() WHERE "id" = ${state.claims.sub}::uuid
    `
    const user = await deps.prisma.user.findUniqueOrThrow({ where: { id: state.claims.sub } })
    return createApiResponse(MeResponseSchema.parse(await buildMeResponse(
      deps.prisma, user, state.claims, deps.config, {
        assuranceResolver: deps.uoaAssuranceResolver, uoaReadScope: requestUoaReadOf(actor), admittedActor: actor,
      },
    )))
  })
}
