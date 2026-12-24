import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  NessieCalendarCreateSchema, NessieCalendarEventSchema, NessieCalendarListSchema, NessieCalendarRenameSchema,
  NessieEventWriteSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  createCalendarForPerson,
  createEventForPerson,
  listCalendarsForPerson,
  removeCalendarForPerson,
  removeEventForPerson,
  renameCalendarForPerson,
  updateEventForPerson,
  type NessieCalendarOutcome,
} from '../services/nessie-calendars.js'
import { publishDirectoryChange } from '../realtime/publish-invalidation.js'
import type { RouteDeps } from './types.js'

const REFUSALS = {
  exists: [409, 'CALENDAR_EXISTS'],
  forbidden: [403, 'FORBIDDEN'],
  invalid: [400, 'VALIDATION_ERROR'],
  limit: [409, 'CALENDAR_LIMIT'],
  not_found: [404, 'NOT_FOUND'],
  team_required: [409, 'TEAM_REQUIRED'],
} as const

const Id = z.string().uuid()

/**
 * Calendars kept in Nessie (docs/standards/nessie-calendars.md): the team's,
 * a project's and a person's own, and the events on them. The Calendar page
 * calls these; the paired-agent tools (`nessie_calendar_*`) call the same
 * functions (`api/src/services/nessie-calendars.ts`). The events themselves
 * are read with the team's week (`GET /api/v1/comms/calendar/team-week`).
 */
export const registerNessieCalendarRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps
  const person = (request: Parameters<RouteDeps['requireActorContext']>[0], reply: FastifyReply) => {
    const actorContext = deps.requireActorContext(request, reply)
    return actorContext && deps.requireUserActor(actorContext, reply) ? actorContext : null
  }
  /** The answer, or the refusal in the words the service gave. */
  const answered = <T>(reply: FastifyReply, outcome: NessieCalendarOutcome<T>): outcome is { ok: true; value: T } => {
    if (outcome.ok) return true
    const [status, code] = REFUSALS[outcome.reason]
    sendApiError(reply, status, code, outcome.message)
    return false
  }
  const idOf = (reply: FastifyReply, raw: unknown): string | null => {
    const parsed = Id.safeParse(raw)
    if (parsed.success) return parsed.data
    sendApiError(reply, 404, 'NOT_FOUND', 'That is not in this team.')
    return null
  }

  app.get('/api/v1/comms/calendars', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const outcome = await listCalendarsForPerson(prisma, actorContext)
    if (!answered(reply, outcome)) return reply
    reply.header('cache-control', 'private, no-store')
    return createApiResponse(NessieCalendarListSchema.parse(outcome.value))
  })

  app.post('/api/v1/comms/calendars', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const input = parseInput(NessieCalendarCreateSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await createCalendarForPerson(prisma, actorContext, input)
    if (!answered(reply, outcome)) return reply
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'calendar', id: outcome.value.id })
    reply.code(201)
    return createApiResponse(outcome.value)
  })

  app.patch('/api/v1/comms/calendars/:calendarId', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const calendarId = idOf(reply, routeParams(request.params).calendarId)
    if (!calendarId) return reply
    const input = parseInput(NessieCalendarRenameSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await renameCalendarForPerson(prisma, actorContext, calendarId, input.name)
    if (!answered(reply, outcome)) return reply
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'calendar', id: calendarId })
    return createApiResponse(outcome.value)
  })

  app.delete('/api/v1/comms/calendars/:calendarId', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const calendarId = idOf(reply, routeParams(request.params).calendarId)
    if (!calendarId) return reply
    const outcome = await removeCalendarForPerson(prisma, actorContext, calendarId)
    if (!answered(reply, outcome)) return reply
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'calendar', id: calendarId })
    return createApiResponse(outcome.value)
  })

  app.post('/api/v1/comms/calendars/:calendarId/events', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const calendarId = idOf(reply, routeParams(request.params).calendarId)
    if (!calendarId) return reply
    const input = parseInput(NessieEventWriteSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await createEventForPerson(prisma, actorContext, calendarId, input)
    if (!answered(reply, outcome)) return reply
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'calendar', id: calendarId })
    reply.code(201)
    return createApiResponse(NessieCalendarEventSchema.parse(outcome.value))
  })

  app.put('/api/v1/comms/calendars/events/:eventId', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const eventId = idOf(reply, routeParams(request.params).eventId)
    if (!eventId) return reply
    const input = parseInput(NessieEventWriteSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await updateEventForPerson(prisma, actorContext, eventId, input)
    if (!answered(reply, outcome)) return reply
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'calendar', id: eventId })
    return createApiResponse(NessieCalendarEventSchema.parse(outcome.value))
  })

  app.delete('/api/v1/comms/calendars/events/:eventId', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const eventId = idOf(reply, routeParams(request.params).eventId)
    if (!eventId) return reply
    const outcome = await removeEventForPerson(prisma, actorContext, eventId)
    if (!answered(reply, outcome)) return reply
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'calendar', id: eventId })
    return createApiResponse(outcome.value)
  })
}
