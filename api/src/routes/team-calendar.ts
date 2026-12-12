import type { FastifyInstance } from 'fastify'
import { TeamCalendarQuerySchema, TeamCalendarWeekSchema, teamCalendarPeopleOf } from '@nessie/schemas'
import type { TeamCalendarWeekDeps } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readTeamWeekForPerson } from '../services/team-calendar.js'
import type { RouteDeps } from './types.js'

const REFUSALS = {
  denied: [403, 'FORBIDDEN'],
  team_required: [409, 'TEAM_REQUIRED'],
  unavailable: [503, 'TEAM_UNAVAILABLE'],
} as const

/**
 * `GET /api/v1/comms/calendar/team-week?from&to&people`: the selected team's shared
 * view of a range of days, for any team. The family Calendar and the Calendar
 * page both draw it; `nessie_calendar_get` answers a paired agent from the
 * same function. docs/standards/team-calendar.md.
 */
export const registerTeamCalendarRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: { fetch?: TeamCalendarWeekDeps['fetch'] } = {},
): void => {
  app.get('/api/v1/comms/calendar/team-week', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const query = parseInput(TeamCalendarQuerySchema, request.query ?? {}, reply)
    if (!query) return reply
    const outcome = await readTeamWeekForPerson(deps, actorContext, {
      from: query.from, to: query.to, people: teamCalendarPeopleOf(query),
    }, { fetch: options.fetch, warn: (details, message) => request.log.warn(details, message) })
    if (!outcome.ok) {
      const [status, code] = REFUSALS[outcome.reason]
      sendApiError(reply, status, code, outcome.message)
      return reply
    }
    // Read now for this reader; no shared cache may keep another person's week.
    reply.header('cache-control', 'private, no-store')
    return createApiResponse(TeamCalendarWeekSchema.parse(outcome.week))
  })
}
