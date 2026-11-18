import type { FastifyInstance } from 'fastify'
import { TeamCalendarQuerySchema, TeamCalendarWeekSchema } from '@nessie/schemas'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { calendarFetch } from '@nessie/team-admin/google-calendar-transport'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readTeamCalendarWeek, TeamCalendarAccessError, type TeamCalendarWeekDeps } from '../services/team-calendar-week.js'
import type { RouteDeps } from './types.js'

/**
 * `GET /api/calendar/team-week?from&to`: the selected team's shared view of a
 * range of days, for any team. The family Calendar draws it; the work
 * interface reads the same route. docs/standards/team-calendar.md.
 */
export const registerTeamCalendarRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: { fetch?: TeamCalendarWeekDeps['fetch'] } = {},
): void => {
  app.get('/api/calendar/team-week', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const query = parseInput(TeamCalendarQuerySchema, request.query ?? {}, reply)
    if (!query) return reply
    if (!isSelectedTeam(actorContext.tenant.teamId)) {
      sendApiError(reply, 409, 'TEAM_REQUIRED', 'Choose a team to see its calendar.')
      return reply
    }
    try {
      const week = await readTeamCalendarWeek({
        prisma: deps.prisma,
        encryptionKeyRing: deps.encryptionKeyRing,
        fetch: options.fetch ?? calendarFetch,
        assuranceResolver: deps.uoaAssuranceResolver,
        taskVisibility: await deps.taskVisibilityFor(actorContext),
        // The cause's name only: a provider error can carry account detail.
        onReadFailure: ({ connectionId, provider, error }) => request.log.warn({
          connectionId, provider, cause: error instanceof Error ? error.name : 'unknown',
        }, 'team calendar: a connected calendar could not be read'),
      }, {
        actorContext,
        teamId: selectedTeamIdOf(actorContext.tenant),
        from: query.from,
        to: query.to,
      })
      // Read now for this reader; no shared cache may keep another person's week.
      reply.header('cache-control', 'private, no-store')
      return createApiResponse(TeamCalendarWeekSchema.parse(week))
    } catch (error) {
      if (error instanceof TeamCalendarAccessError) {
        sendApiError(reply, error.status === 'denied' ? 403 : 503,
          error.status === 'denied' ? 'FORBIDDEN' : 'TEAM_UNAVAILABLE', error.message)
        return reply
      }
      throw error
    }
  })
}
