import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import {
  NessieCalendarChangeSchema, NessieCalendarCreateSchema, NessieCalendarEventSchema, NessieCalendarListSchema,
  NessieEventPatchSchema, NessieEventScopeSchema, NessieEventWriteSchema,
} from '@nessie/schemas'
import { NESSIE_CALENDAR_ALIASES } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../lib/api.js'
import {
  changeCalendarForPerson,
  createCalendarForPerson,
  createEventForPerson,
  listCalendarsForPerson,
  patchEventForPerson,
  removeCalendarForPerson,
  removeEventForPerson,
  updateEventForPerson,
} from '../services/nessie-calendars.js'
import { calendarRouteKit } from './calendar-route-kit.js'
import type { RouteDeps } from './types.js'

const Id = z.string().uuid()
const RemoveQuery = z.object({ scope: NessieEventScopeSchema.default('one') }).strict()
/** The calendar a new event goes on: an id, or one of the two that are made with their first event. */
const CalendarForEvent = z.union([Id, z.enum(NESSIE_CALENDAR_ALIASES)])

/**
 * Calendars kept in Nessie (docs/standards/nessie-calendars.md): the team's,
 * a project's and a person's own, and the events on them. The Calendar page
 * calls these; the paired-agent tools (`nessie_calendar_*`) call the same
 * functions (`api/src/services/nessie-calendars.ts`). The events themselves
 * are read with the team's week (`GET /api/v1/comms/calendar/team-week`).
 */
export const registerNessieCalendarRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma } = deps
  const { answered, changed, idOf, person } = calendarRouteKit(deps)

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
    changed(actorContext, outcome.value.id)
    reply.code(201)
    return createApiResponse(outcome.value)
  })

  app.patch('/api/v1/comms/calendars/:calendarId', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const calendarId = idOf(reply, routeParams(request.params).calendarId)
    if (!calendarId) return reply
    const input = parseInput(NessieCalendarChangeSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await changeCalendarForPerson(prisma, actorContext, calendarId, input)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, calendarId)
    return createApiResponse(outcome.value)
  })

  app.delete('/api/v1/comms/calendars/:calendarId', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const calendarId = idOf(reply, routeParams(request.params).calendarId)
    if (!calendarId) return reply
    const outcome = await removeCalendarForPerson(prisma, actorContext, calendarId)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, calendarId)
    return createApiResponse(outcome.value)
  })

  app.post('/api/v1/comms/calendars/:calendarId/events', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const calendar = CalendarForEvent.safeParse(routeParams(request.params).calendarId)
    const calendarId = calendar.success ? calendar.data : idOf(reply, null)
    if (!calendarId) return reply
    const input = parseInput(NessieEventWriteSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await createEventForPerson(prisma, actorContext, calendarId, input)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, outcome.value.calendarId)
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
    changed(actorContext, eventId)
    return createApiResponse(NessieCalendarEventSchema.parse(outcome.value))
  })

  app.patch('/api/v1/comms/calendars/events/:eventId', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const eventId = idOf(reply, routeParams(request.params).eventId)
    if (!eventId) return reply
    const input = parseInput(NessieEventPatchSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await patchEventForPerson(prisma, actorContext, eventId, input)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, eventId)
    return createApiResponse(NessieCalendarEventSchema.parse(outcome.value))
  })

  app.delete('/api/v1/comms/calendars/events/:eventId', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const eventId = idOf(reply, routeParams(request.params).eventId)
    if (!eventId) return reply
    const query = parseInput(RemoveQuery, request.query ?? {}, reply)
    if (!query) return reply
    const outcome = await removeEventForPerson(prisma, actorContext, eventId, query.scope)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, eventId)
    return createApiResponse(outcome.value)
  })
}
