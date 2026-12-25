import type { AgentAccessScope } from '@prisma/client'
import {
  CalendarRepeatSchema, ClientTaskReferenceSchema, NESSIE_CALENDAR_MAX_PLANNERS, NESSIE_CALENDAR_NAME_MAX,
  NESSIE_EVENT_MAX_ATTENDEES, NESSIE_EVENT_MAX_BOOKABLES, NessieCalendarChangeSchema, NessieCalendarCreateSchema,
  NessieCalendarKindSchema, NessieEventKindSchema, NessieEventPatchSchema, NessieEventScopeSchema,
  NessieEventTravelSchema, NessieEventWriteSchema,
} from '@nessie/schemas'
import { NESSIE_CALENDAR_ALIASES } from '@nessie/team-admin'
import { z } from 'zod'

import type { McpCalendarRuntime } from '../calendar-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const id = z.string().uuid()
const calendarId = z.union([id, z.enum(NESSIE_CALENDAR_ALIASES)]).describe(
  'A calendar id from nessie_calendar_list. For a new event also `schedule`, the team’s calendar for shifts, or '
  + '`mine`, the person’s own; both are made with their first event.')
const eventId = id.describe('An event id from nessie_calendar_get, nessie_schedule_get or nessie_calendar_linked_get.')
const instant = (what: string) => z.string().datetime({ offset: true })
  .describe(`${what}, as an ISO 8601 instant with an offset, such as 2026-11-23T09:00:00+01:00.`)

const optionalEventShape = {
  title: z.string().trim().min(1).max(500).optional(),
  start: instant('When it starts').optional(),
  end: instant('When it ends').optional(),
  allDay: z.boolean().optional().describe('Shown as a whole day. Start and end are still instants.'),
  location: z.string().trim().max(500).nullable().optional()
    .describe('Where, in words. Prefer `placeId` for a place the team keeps.'),
  notes: z.string().trim().max(20_000).nullable().optional(),
  away: z.boolean().optional()
    .describe('The people named are away for it (a holiday or day off), not in a meeting.'),
  everyone: z.boolean().optional().describe('It names every member of the team, whoever joins later included.'),
  attendees: z.array(id).max(NESSIE_EVENT_MAX_ATTENDEES).optional()
    .describe('The people it takes time from: user ids from `roster` in nessie_calendar_get. '
      + 'An event that names nobody takes nobody’s time.'),
  kind: NessieEventKindSchema.optional().describe(
    '`event` (default), `shift` (work with who, where and what for), `journey` (travel) or `block` (own time set aside).'),
  draft: z.boolean().optional()
    .describe('True keeps it from the people named until it is published. False publishes it and tells them.'),
  projectId: id.nullable().optional(),
  taskId: id.nullable().optional().describe('A ticket; it brings its project.'),
  client: ClientTaskReferenceSchema.nullable().optional().describe('A customer’s CRM record.'),
  placeId: id.nullable().optional().describe('Where it is; for a journey, where it goes. From nessie_schedule_get.'),
  fromPlaceId: id.nullable().optional().describe('For a journey: the place it starts from.'),
  fromLocation: z.string().trim().max(500).nullable().optional().describe('For a journey: where it starts, in words.'),
  crewId: id.nullable().optional().describe('A crew; without `attendees` it brings its people, lead and vehicles.'),
  leadUserId: id.nullable().optional().describe('Who leads the shift, or drives the journey.'),
  headcount: z.number().int().min(1).max(500).nullable().optional()
    .describe('How many people the shift needs. More than are named leaves places people can take.'),
  breakMinutes: z.number().int().min(0).max(600).nullable().optional(),
  distanceKm: z.number().min(0).max(20_000).nullable().optional(),
  bookableIds: z.array(id).max(NESSIE_EVENT_MAX_BOOKABLES).optional()
    .describe('Vehicles, equipment and rooms it takes.'),
  travel: z.object({ there: NessieEventTravelSchema.nullable(), back: NessieEventTravelSchema.nullable() }).strict()
    .optional()
    .describe('A shift’s journeys there and back, kept beside it and moved with it. A way that is null has none.'),
  repeat: CalendarRepeatSchema.nullable().optional().describe('Repeats it until a date; null ends the series here.'),
}

type Refusal = { ok: false; message: string }
const withCalendars = async <T>(
  context: McpToolContext,
  scope: AgentAccessScope,
  run: (calendars: McpCalendarRuntime['calendars']) => Promise<{ ok: true; value: T } | Refusal>,
): Promise<unknown> => {
  requireScope(context.scopes, scope)
  if (!context.calendar) return { error: 'The calendar is not available here.' }
  const outcome = await run(context.calendar.calendars)
  return outcome.ok ? outcome.value : { error: outcome.message }
}

const without = (input: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(input).filter(([key]) => !keys.includes(key)))
const wrong = (error: z.ZodError): Refusal => {
  const issue = error.issues[0]
  return {
    ok: false,
    message: [issue?.path.join('.'), issue?.message].filter(Boolean).join(': ') || 'Check the fields given.',
  }
}

const CalendarActionSchema = z.enum(['create', 'change', 'remove'])
const EventActionSchema = z.enum(['create', 'change', 'remove'])

export const nessieCalendarTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_calendar_list', title: 'List calendars kept in Nessie', effect: 'read', inputSchema: {},
    description: 'List the granting person’s calendars in the selected team: `calendars` kept in Nessie (the '
      + 'team’s, which every member reads; a project’s, for people who can open the project; their own) and '
      + '`accounts`, their own Google or Outlook accounts and whether each calendar can be read. '
      + '`canChange` says whether they may add events. Events come with nessie_calendar_get.',
    run: (context) => withCalendars(context, 'calendar_read', (calendars) => calendars.list(context.actorContext)),
  },
  {
    name: 'nessie_calendar_write', title: 'Create, change or remove a Nessie calendar', effect: 'write',
    effectForInput: ({ action }) => action === 'remove' ? 'delete' : 'write',
    inputSchema: {
      action: CalendarActionSchema,
      calendarId: id.optional().describe('A calendar id from nessie_calendar_list.'),
      kind: NessieCalendarKindSchema.optional().describe('For create: `team`, `project`, or `person`.'),
      name: z.string().trim().min(1).max(NESSIE_CALENDAR_NAME_MAX).optional()
        .describe('Name for create (team/project) or change.'),
      projectId: id.optional().describe('The project, for a project calendar.'),
      planners: z.object({ only: z.boolean(), userIds: z.array(id).max(NESSIE_CALENDAR_MAX_PLANNERS) }).strict()
        .optional()
        .describe('For change, a team calendar only: `only` true leaves changing it to `userIds` and the team’s '
          + 'owners and admins; everybody else still reads it.'),
    },
    description: 'Create, change or permanently remove a calendar kept in Nessie (`action`: create, change or remove). '
      + 'change takes `name`, `planners` or both. remove deletes the calendar and all its events for good and uses the '
      + 'delete runner.',
    run: (context, input) => withCalendars(context, 'calendar_write', async (calendars) => {
      const action = CalendarActionSchema.parse(input.action)
      if (action === 'create') {
        const parsed = NessieCalendarCreateSchema.safeParse(
          input.kind === 'person' ? { kind: 'person' } : { kind: input.kind, name: input.name, projectId: input.projectId },
        )
        if (!parsed.success) {
          return { ok: false, message: 'Give a kind; a team or project calendar needs a name, and a project one its projectId.' }
        }
        return calendars.create(context.actorContext, parsed.data)
      }
      const target = id.parse(input.calendarId)
      if (action === 'remove') return calendars.remove(context.actorContext, target)
      const change = NessieCalendarChangeSchema.safeParse({ name: input.name, planners: input.planners })
      if (!change.success) return { ok: false, message: 'Give a new name, or who may change the calendar.' }
      return calendars.change(context.actorContext, target, change.data)
    }),
  },
  {
    name: 'nessie_calendar_event_write', title: 'Create, change or remove a Nessie calendar event', effect: 'write',
    effectForInput: ({ action }) => action === 'remove' ? 'delete' : 'write',
    inputSchema: {
      action: EventActionSchema,
      calendarId: calendarId.optional(),
      eventId: eventId.optional(),
      scope: NessieEventScopeSchema.optional().describe(
        'For an event that repeats: `one` (default), `following` (this and later ones) or `all`.'),
      ...optionalEventShape,
    },
    description: 'Create (`calendarId`, `title`, `start`, `end` and any other field), change (`eventId` and only the '
      + 'fields to change; null clears one) or remove (`eventId`, delete runner) an event, shift, journey or block of '
      + 'time on a calendar kept in Nessie. Teammates named on a published shift are told in Nessie; nobody outside '
      + 'the team is ever told. A clash never stops a save: read `checks` in nessie_schedule_get afterwards.',
    run: (context, input) => withCalendars(context, 'calendar_write', async (calendars) => {
      const action = EventActionSchema.parse(input.action)
      if (action === 'create') {
        const event = NessieEventWriteSchema.safeParse({
          ...without(input, ['action', 'calendarId', 'eventId', 'scope']),
          location: input.location ?? undefined, notes: input.notes ?? undefined,
        })
        if (!event.success) return wrong(event.error)
        return calendars.createEvent(context.actorContext, calendarId.parse(input.calendarId), event.data)
      }
      const target = eventId.parse(input.eventId)
      if (action === 'remove') {
        return calendars.removeEvent(
          context.actorContext, target, NessieEventScopeSchema.default('one').parse(input.scope))
      }
      const patch = NessieEventPatchSchema.safeParse(without(input, ['action', 'eventId']))
      if (!patch.success) return wrong(patch.error)
      return calendars.patchEvent(context.actorContext, target, patch.data)
    }),
  },
]
