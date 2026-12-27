import type { FastifyInstance } from 'fastify'
import { MeetingAccessSchema, MeetingCreateSchema } from '@nessie/schemas'
import type { TeamCalendarWeekDeps } from '@nessie/team-admin'

import { createApiResponse, parseInput, parseOutput, sendApiError } from '../lib/api.js'
import { isCommsProviderConnectable } from '../services/comms/oauth-config.js'
import { readMeetingAccess, scheduleMeetingForPerson } from '../services/team-calendar.js'
import { publishDirectoryChange } from '../realtime/publish-invalidation.js'
import type { RouteDeps } from './types.js'

/**
 * `POST /api/v1/comms/calendar/meetings`: one event on the organiser's own calendar,
 * with the guests invited by the provider. The Calendar page's "Schedule a
 * meeting"; `nessie_calendar_meeting_create` and the agents'
 * `calendar_event_create` create the same event the same way. Nobody else's
 * calendar is written. docs/standards/team-calendar.md → "A meeting for a group".
 */
export const registerTeamCalendarMeetingRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: { fetch?: TeamCalendarWeekDeps['fetch']; canConnectCalendar?: () => boolean } = {},
): void => {
  const canConnectCalendar = options.canConnectCalendar ?? (() =>
    isCommsProviderConnectable('google') || isCommsProviderConnectable('microsoft'))

  app.get('/api/v1/comms/calendar/meetings/access', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    reply.header('cache-control', 'private, no-store')
    const access = await readMeetingAccess(deps.prisma, actorContext)
    if (!access) {
      sendApiError(reply, 409, 'TEAM_REQUIRED', 'Choose a team to schedule a meeting.')
      return reply
    }
    const refusal = access.refusal === 'not_connected' && !canConnectCalendar() ? 'no_provider' : access.refusal
    return createApiResponse(parseOutput(MeetingAccessSchema, { refusal }))
  })

  app.post('/api/v1/comms/calendar/meetings', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!deps.requireUserActor(actorContext, reply)) return reply
    const meeting = parseInput(MeetingCreateSchema, request.body ?? {}, reply)
    if (!meeting) return reply
    const outcome = await scheduleMeetingForPerson(deps, actorContext, meeting, {
      fetch: options.fetch, warn: (details, message) => request.log.warn(details, message),
    })
    if (outcome.ok) {
      publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'calendar', id: outcome.created.id })
      reply.code(201)
      return createApiResponse(outcome.created)
    }
    if (outcome.reason === 'team_required') sendApiError(reply, 409, 'TEAM_REQUIRED', outcome.message)
    else if (outcome.reason === 'not_writable') {
      sendApiError(reply, 409, 'CALENDAR_NOT_WRITABLE', outcome.message, undefined, { reason: outcome.refusal })
    } else sendApiError(reply, 502, 'CALENDAR_UNAVAILABLE', outcome.message)
    return reply
  })
}
