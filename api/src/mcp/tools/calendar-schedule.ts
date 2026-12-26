import type { AgentAccessScope } from '@prisma/client'
import {
  CalendarBookableKindSchema, CalendarBookablePatchSchema, CalendarBookableWriteSchema, CalendarCopySchema,
  CalendarCrewPatchSchema, CalendarCrewWriteSchema, CalendarLinkedQuerySchema, calendarRecordKey,
  CalendarPlacePatchSchema, CalendarPlaceWriteSchema, CalendarPublishSchema, CalendarScheduleQuerySchema,
  ClientTaskReferenceSchema, NESSIE_EVENT_MAX_ATTENDEES, NESSIE_EVENT_MAX_BOOKABLES, NessieEventAnswerWriteSchema,
  PersonColourSchema, TEAM_CALENDAR_MAX_RANGE_DAYS,
} from '@nessie/schemas'
import { z } from 'zod'

import type { McpCalendarRuntime } from '../calendar-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const id = z.string().uuid()
const eventId = id.describe('An event id from nessie_schedule_get, nessie_calendar_get or nessie_calendar_linked_get.')
const instant = (what: string) => z.string().datetime({ offset: true })
  .describe(`${what}, as an ISO 8601 instant with an offset, such as 2026-11-23T09:00:00+01:00.`)

type Answer = { ok: true; value: unknown } | { ok: false; message: string }
const withSchedule = async (
  context: McpToolContext,
  scope: AgentAccessScope,
  run: (schedule: McpCalendarRuntime['schedule']) => Promise<Answer>,
): Promise<unknown> => {
  requireScope(context.scopes, scope)
  if (!context.calendar) return { error: 'The calendar is not available here.' }
  const outcome = await run(context.calendar.schedule)
  return outcome.ok ? outcome.value : { error: outcome.message }
}
const refused = (message: string): Answer => ({ ok: false, message })
const wrong = (error: z.ZodError): Answer => {
  const issue = error.issues[0]
  return refused([issue?.path.join('.'), issue?.message].filter(Boolean).join(': ') || 'Check the fields given.')
}

const RespondActionSchema = z.enum(['accept', 'decline', 'clear', 'start', 'finish', 'reset', 'take'])
const ScheduleActionSchema = z.enum(['publish', 'copy'])
const ResourceSchema = z.enum(['crew', 'place', 'bookable'])
const ResourceActionSchema = z.enum(['create', 'change', 'remove'])

type ResourceAction = 'create' | 'change'
/** One kind of thing a team plans with; the page's own schemas decide what each one takes. */
const written = async (
  action: ResourceAction, rawId: unknown, fields: Record<string, unknown>, kind: {
    create: (fields: Record<string, unknown>) => Promise<Answer>
    change: (id: string, fields: Record<string, unknown>) => Promise<Answer>
  },
): Promise<Answer> => action === 'create' ? kind.create(fields) : kind.change(id.parse(rawId), fields)

const checked = <Value>(
  schema: z.ZodType<Value, z.ZodTypeDef, unknown>, fields: Record<string, unknown>,
  then: (value: Value) => Promise<Answer>,
): Promise<Answer> => {
  const parsed = schema.safeParse(fields)
  return parsed.success ? then(parsed.data) : Promise.resolve(wrong(parsed.error))
}

const writeResource = async (
  context: McpToolContext, schedule: McpCalendarRuntime['schedule'], input: Record<string, unknown>,
): Promise<Answer> => {
  const resource = ResourceSchema.parse(input.resource)
  const action = ResourceActionSchema.parse(input.action)
  const fields = Object.fromEntries(
    Object.entries(input).filter(([key]) => key !== 'action' && key !== 'resource' && key !== 'id'))
  const actor = context.actorContext
  const { crews, places, bookables } = schedule
  if (action === 'remove') {
    return ({ crew: crews, place: places, bookable: bookables })[resource].remove(actor, id.parse(input.id))
  }
  if (resource === 'crew') {
    return written(action, input.id, fields, {
      create: (given) => checked(CalendarCrewWriteSchema, given, (value) => crews.create(actor, value)),
      change: (target, given) => checked(CalendarCrewPatchSchema, given, (value) => crews.patch(actor, target, value)),
    })
  }
  if (resource === 'place') {
    return written(action, input.id, fields, {
      create: (given) => checked(CalendarPlaceWriteSchema, given, (value) => places.create(actor, value)),
      change: (target, given) =>
        checked(CalendarPlacePatchSchema, given, (value) => places.patch(actor, target, value)),
    })
  }
  return written(action, input.id, fields, {
    create: (given) => checked(CalendarBookableWriteSchema, given, (value) => bookables.create(actor, value)),
    change: (target, given) =>
      checked(CalendarBookablePatchSchema, given, (value) => bookables.patch(actor, target, value)),
  })
}

export const calendarScheduleTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_schedule_get', title: 'Read the team’s shifts', effect: 'read',
    inputSchema: { from: instant('The start of the range'), to: instant('The end of the range') },
    description: 'Read a range of the team’s planned work: every calendar kept in Nessie the person may read with its '
      + 'events, shifts and journeys, drafts included where they may plan; `people` with working hours and time off; '
      + '`crews`, `places` and `bookables` (vehicles, equipment, rooms); `travel`, how long journeys between places '
      + 'last took; and `checks`, what does not work: somebody in two places, away, outside their hours or short of '
      + 'rest, a vehicle taken twice, too few people or seats, no time for the journey; one with `repeats` only says '
      + 'another again, from the other shift or a journey. People’s own connected '
      + `calendars are in nessie_calendar_get, not here. At most ${TEAM_CALENDAR_MAX_RANGE_DAYS} days.`,
    run: (context, input) => withSchedule(context, 'calendar_read', async (schedule) => {
      const query = CalendarScheduleQuerySchema.safeParse(input)
      return query.success ? schedule.read(context.actorContext, query.data) : wrong(query.error)
    }),
  },
  {
    name: 'nessie_calendar_event_get', title: 'Read one event or shift', effect: 'read', inputSchema: { eventId },
    description: 'Read one event of a calendar kept in Nessie whole: who, where, what for, its journeys, its place in '
      + 'a series, what each person answered, when they started and finished, what does not work (`checks`), and what '
      + 'the person may do with it.',
    run: (context, input) => withSchedule(context, 'calendar_read', (schedule) =>
      schedule.event(context.actorContext, eventId.parse(input.eventId))),
  },
  {
    name: 'nessie_calendar_linked_get', title: 'Read what is planned for one thing', effect: 'read',
    inputSchema: {
      projectId: id.optional(), taskId: id.optional(), placeId: id.optional(), crewId: id.optional(),
      bookableId: id.optional(), userId: id.optional().describe('A teammate, from `roster` in nessie_calendar_get.'),
      client: ClientTaskReferenceSchema.pick({ provider: true, objectId: true, recordId: true }).strict().optional()
        .describe('A customer’s CRM record.'),
      when: z.enum(['ahead', 'past']).optional().describe('`ahead` (default) or `past`.'),
      cursor: id.optional().describe('`nextCursor` of the page before.'),
      limit: z.number().int().min(1).max(100).optional(),
    },
    description: 'List the events, shifts and journeys planned for exactly one project, ticket, customer, place, crew, '
      + 'vehicle or person, soonest first, or latest first for `past`.',
    run: (context, input) => withSchedule(context, 'calendar_read', async (schedule) => {
      const client = ClientTaskReferenceSchema.pick({ provider: true, objectId: true, recordId: true }).strict()
        .optional().parse(input.client)
      const query = CalendarLinkedQuerySchema.safeParse(Object.fromEntries(Object.entries({
        project: input.projectId, task: input.taskId, place: input.placeId, crew: input.crewId,
        bookable: input.bookableId, person: input.userId, record: client && calendarRecordKey(client),
        when: input.when, cursor: input.cursor, limit: input.limit,
      }).filter(([, value]) => value !== undefined)))
      return query.success ? schedule.linked(context.actorContext, query.data)
        : refused('Name exactly one project, ticket, customer, place, crew, vehicle or person.')
    }),
  },
  {
    name: 'nessie_schedule_write', title: 'Publish or copy shifts', effect: 'write',
    inputSchema: {
      action: ScheduleActionSchema,
      from: instant('The start of the range').optional(),
      to: instant('The end of the range').optional(),
      eventIds: z.array(id).min(1).max(1000).optional().describe('For publish: these drafts, in place of a range.'),
      onto: instant('For copy: where the start of the range lands').optional(),
    },
    description: 'publish: make the drafts in `from`–`to`, or those in `eventIds`, final and tell the people named, once '
      + 'each. copy: copy the shifts and journeys in `from`–`to` so that `from` lands on `onto`, as drafts.',
    run: (context, input) => withSchedule(context, 'calendar_write', async (schedule) => {
      if (ScheduleActionSchema.parse(input.action) === 'copy') {
        const copy = CalendarCopySchema.safeParse({ from: input.from, to: input.to, onto: input.onto })
        return copy.success ? schedule.copy(context.actorContext, copy.data) : wrong(copy.error)
      }
      const publish = CalendarPublishSchema.safeParse(
        input.eventIds === undefined ? { from: input.from, to: input.to } : { eventIds: input.eventIds })
      return publish.success ? schedule.publish(context.actorContext, publish.data)
        : refused(`Give \`from\` before \`to\`, at most ${TEAM_CALENDAR_MAX_RANGE_DAYS} days apart, or \`eventIds\`.`)
    }),
  },
  {
    name: 'nessie_schedule_resource_write', title: 'Keep crews, places, vehicles and equipment', effect: 'write',
    effectForInput: ({ action }) => action === 'remove' ? 'delete' : 'write',
    inputSchema: {
      resource: ResourceSchema.describe('`crew`, `place`, or `bookable` (a vehicle, equipment or a room).'),
      action: ResourceActionSchema,
      id: id.optional().describe('Its id from nessie_schedule_get, for change and remove.'),
      name: z.string().trim().min(1).max(120).optional(),
      notes: z.string().trim().max(5_000).optional()
        .describe('For a place, what somebody needs to get in: a gate code, who to ask for, where to park.'),
      colour: PersonColourSchema.nullable().optional().describe('Crew only.'),
      members: z.array(id).max(NESSIE_EVENT_MAX_ATTENDEES).optional()
        .describe('Crew only: user ids. Future shifts follow.'),
      leadUserId: id.nullable().optional().describe('Crew only.'),
      placeId: id.nullable().optional().describe('Crew only: where it sets out from.'),
      bookableIds: z.array(id).max(NESSIE_EVENT_MAX_BOOKABLES).optional().describe('Crew only: what it usually takes.'),
      address: z.string().trim().max(500).optional().describe('Place only.'),
      kind: CalendarBookableKindSchema.optional().describe('Bookable only.'),
      detail: z.string().trim().max(200).optional()
        .describe('Bookable only: a number plate, serial number or floor.'),
      seats: z.number().int().min(1).max(500).nullable().optional()
        .describe('Bookable only: how many people it carries or holds.'),
    },
    description: 'Create, change (only the fields given) or remove (delete runner) one of the team’s crews, places, '
      + 'vehicles, equipment or rooms. Removing one keeps the shifts that used it.',
    run: (context, input) => withSchedule(context, 'calendar_write', (schedule) =>
      writeResource(context, schedule, input)),
  },
  {
    name: 'nessie_calendar_shift_respond', title: 'Answer, start or take a shift', effect: 'write',
    inputSchema: {
      eventId, action: RespondActionSchema,
      note: z.string().trim().max(500).optional().describe('With accept or decline: a word to the planner.'),
    },
    description: 'For the granting person only: accept or decline a shift they are on (`clear` takes the answer back), '
      + '`start` or `finish` it (`reset` forgets both), or `take` an open place on one. A decline leaves them on the '
      + 'shift until a planner acts, and tells the planner.',
    run: (context, input) => withSchedule(context, 'calendar_write', async (schedule) => {
      const target = eventId.parse(input.eventId)
      const action = RespondActionSchema.parse(input.action)
      if (action === 'take') return schedule.take(context.actorContext, target)
      if (action === 'start' || action === 'finish' || action === 'reset') {
        const progress = ({ start: 'started', finish: 'finished', reset: 'reset' } as const)[action]
        return schedule.progress(context.actorContext, target, { progress })
      }
      const answer = ({ accept: 'accepted', decline: 'declined', clear: null } as const)[action]
      return schedule.answer(context.actorContext, target, NessieEventAnswerWriteSchema.parse(
        input.note === undefined ? { answer } : { answer, note: input.note }))
    }),
  },
]
