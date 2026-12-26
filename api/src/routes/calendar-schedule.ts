import type { FastifyInstance } from 'fastify'
import {
  CalendarBookablePatchSchema, CalendarBookableSchema, CalendarBookableWriteSchema, CalendarCopySchema,
  CalendarCrewPatchSchema, CalendarCrewSchema, CalendarCrewWriteSchema, CalendarLinkedQuerySchema, CalendarLinkedSchema,
  CalendarPlacePatchSchema, CalendarPlaceSchema, CalendarPlaceWriteSchema, CalendarPublishSchema,
  CalendarScheduleQuerySchema, CalendarScheduleSchema, CalendarTriedSchema, CalendarTrySchema,
  NessieEventAnswerWriteSchema, NessieEventDetailSchema, NessieEventProgressWriteSchema,
} from '@nessie/schemas'
import type { ZodType, ZodTypeDef } from 'zod'

import { createApiResponse, parseInput } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
import {
  answerForPerson, bookablesForPerson, copyForPerson, crewsForPerson, listLinkedForPerson, placesForPerson,
  progressForPerson, publishForPerson, readEventForPerson, readScheduleForPerson, takePlaceForPerson, tryPlanForPerson,
  type CalendarResourceService,
} from '../services/calendar-schedule.js'
import { calendarRouteKit } from './calendar-route-kit.js'
import type { RouteDeps } from './types.js'

/**
 * Planning a team's work on the calendars kept in Nessie
 * (docs/standards/nessie-calendars.md → "Shifts"): the Shifts read, one event
 * whole, what a person does with a shift they are on, publishing and copying,
 * and the crews, places, vehicles and equipment.
 */
export const registerCalendarScheduleRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { answered, changed, idOf, person } = calendarRouteKit(deps)

  app.get('/api/v1/comms/calendar/schedule', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const query = parseInput(CalendarScheduleQuerySchema, request.query ?? {}, reply)
    if (!query) return reply
    const outcome = await readScheduleForPerson(deps, actorContext, query)
    if (!answered(reply, outcome)) return reply
    reply.header('cache-control', 'private, no-store')
    return createApiResponse(CalendarScheduleSchema.parse(outcome.value))
  })

  // What a shift or journey would run into, asked while it is being written. It saves nothing.
  app.post('/api/v1/comms/calendar/schedule/try', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const input = parseInput(CalendarTrySchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await tryPlanForPerson(deps, actorContext, input)
    if (!answered(reply, outcome)) return reply
    reply.header('cache-control', 'private, no-store')
    return createApiResponse(CalendarTriedSchema.parse(outcome.value))
  })

  app.post('/api/v1/comms/calendar/schedule/publish', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const input = parseInput(CalendarPublishSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await publishForPerson(deps, actorContext, input)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, 'schedule')
    return createApiResponse(outcome.value)
  })

  app.post('/api/v1/comms/calendar/schedule/copy', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const input = parseInput(CalendarCopySchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await copyForPerson(deps, actorContext, input)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, 'schedule')
    return createApiResponse(outcome.value)
  })

  app.get('/api/v1/comms/calendar/linked', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const query = parseInput(CalendarLinkedQuerySchema, request.query ?? {}, reply)
    if (!query) return reply
    const outcome = await listLinkedForPerson(deps, actorContext, query)
    if (!answered(reply, outcome)) return reply
    reply.header('cache-control', 'private, no-store')
    return createApiResponse(CalendarLinkedSchema.parse(outcome.value))
  })

  app.get('/api/v1/comms/calendars/events/:eventId', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const eventId = idOf(reply, routeParams(request.params).eventId)
    if (!eventId) return reply
    const outcome = await readEventForPerson(deps, actorContext, eventId)
    if (!answered(reply, outcome)) return reply
    reply.header('cache-control', 'private, no-store')
    return createApiResponse(NessieEventDetailSchema.parse(outcome.value))
  })

  app.post('/api/v1/comms/calendars/events/:eventId/answer', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const eventId = idOf(reply, routeParams(request.params).eventId)
    if (!eventId) return reply
    const input = parseInput(NessieEventAnswerWriteSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await answerForPerson(deps, actorContext, eventId, input)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, eventId)
    return createApiResponse(outcome.value)
  })

  app.post('/api/v1/comms/calendars/events/:eventId/progress', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const eventId = idOf(reply, routeParams(request.params).eventId)
    if (!eventId) return reply
    const input = parseInput(NessieEventProgressWriteSchema, request.body ?? {}, reply)
    if (!input) return reply
    const outcome = await progressForPerson(deps, actorContext, eventId, input)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, eventId)
    return createApiResponse(outcome.value)
  })

  app.post('/api/v1/comms/calendars/events/:eventId/take', async (request, reply) => {
    const actorContext = person(request, reply)
    if (!actorContext) return reply
    const eventId = idOf(reply, routeParams(request.params).eventId)
    if (!eventId) return reply
    const outcome = await takePlaceForPerson(deps, actorContext, eventId)
    if (!answered(reply, outcome)) return reply
    changed(actorContext, eventId)
    return createApiResponse(outcome.value)
  })

  /** Create, change and remove one kind of thing the team plans with. They are read with the schedule. */
  const resource = <Row, Write, Patch>(
    path: string, service: CalendarResourceService<Row, Write, Patch>,
    schemas: { row: ZodType<Row, ZodTypeDef, unknown>; write: ZodType<Write, ZodTypeDef, unknown>;
      patch: ZodType<Patch, ZodTypeDef, unknown> },
  ): void => {
    app.post(path, async (request, reply) => {
      const actorContext = person(request, reply)
      if (!actorContext) return reply
      const input = parseInput(schemas.write, request.body ?? {}, reply)
      if (!input) return reply
      const outcome = await service.create(deps, actorContext, input)
      if (!answered(reply, outcome)) return reply
      changed(actorContext, 'schedule')
      reply.code(201)
      return createApiResponse(schemas.row.parse(outcome.value))
    })
    app.patch(`${path}/:id`, async (request, reply) => {
      const actorContext = person(request, reply)
      if (!actorContext) return reply
      const id = idOf(reply, routeParams(request.params).id)
      if (!id) return reply
      const input = parseInput(schemas.patch, request.body ?? {}, reply)
      if (!input) return reply
      const outcome = await service.patch(deps, actorContext, id, input)
      if (!answered(reply, outcome)) return reply
      changed(actorContext, 'schedule')
      return createApiResponse(schemas.row.parse(outcome.value))
    })
    app.delete(`${path}/:id`, async (request, reply) => {
      const actorContext = person(request, reply)
      if (!actorContext) return reply
      const id = idOf(reply, routeParams(request.params).id)
      if (!id) return reply
      const outcome = await service.remove(deps, actorContext, id)
      if (!answered(reply, outcome)) return reply
      changed(actorContext, 'schedule')
      return createApiResponse(outcome.value)
    })
  }
  resource('/api/v1/comms/calendar/crews', crewsForPerson,
    { row: CalendarCrewSchema, write: CalendarCrewWriteSchema, patch: CalendarCrewPatchSchema })
  resource('/api/v1/comms/calendar/places', placesForPerson,
    { row: CalendarPlaceSchema, write: CalendarPlaceWriteSchema, patch: CalendarPlacePatchSchema })
  resource('/api/v1/comms/calendar/bookables', bookablesForPerson,
    { row: CalendarBookableSchema, write: CalendarBookableWriteSchema, patch: CalendarBookablePatchSchema })
}
