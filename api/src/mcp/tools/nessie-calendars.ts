import type { AgentAccessScope } from '@prisma/client'
import {
  NESSIE_CALENDAR_NAME_MAX, NESSIE_EVENT_MAX_ATTENDEES, NessieCalendarCreateSchema, NessieCalendarKindSchema,
  NessieEventWriteSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import type { McpCalendarRuntime } from '../calendar-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const calendarId = z.string().uuid().describe('A calendar id from nessie_calendar_list.')
const eventId = z.string().uuid()
  .describe('An event id from `calendars[].events` in nessie_calendar_get.')
const instant = (what: string) => z.string().datetime({ offset: true })
  .describe(`${what}, as an ISO 8601 instant with an offset, such as 2026-11-23T09:00:00+01:00.`)

const optionalEventShape = {
  title: z.string().trim().min(1).max(500).optional(),
  start: instant('When it starts').optional(),
  end: instant('When it ends').optional(),
  allDay: z.boolean().optional().describe('Shown as a whole day. Start and end are still instants.'),
  location: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(20_000).optional(),
  away: z.boolean().optional()
    .describe('The people named are away for it (a holiday or day off), not in a meeting.'),
  everyone: z.boolean().optional().describe('It names every member of the team, whoever joins later included.'),
  attendees: z.array(z.string().uuid()).max(NESSIE_EVENT_MAX_ATTENDEES).optional()
    .describe('The people it takes time from: user ids from `roster` in nessie_calendar_get. '
      + 'An event that names nobody takes nobody’s time.'),
}

const withCalendars = async <T>(
  context: McpToolContext,
  scope: AgentAccessScope,
  run: (calendars: McpCalendarRuntime['calendars']) => Promise<{ ok: true; value: T } | { ok: false; message: string }>,
): Promise<unknown> => {
  requireScope(context.scopes, scope)
  if (!context.calendar) return { error: 'The calendar is not available here.' }
  const outcome = await run(context.calendar.calendars)
  return outcome.ok ? outcome.value : { error: outcome.message }
}

const eventOf = (input: Record<string, unknown>) => NessieEventWriteSchema.safeParse(Object.fromEntries(
  Object.entries(input).filter(([key]) => key !== 'action' && key !== 'calendarId' && key !== 'eventId')))
const EVENT_WORDS = 'Give a title, a start and a later end; attendees are user ids of the team.'

const CalendarActionSchema = z.enum(['create', 'rename', 'remove'])
const EventActionSchema = z.enum(['create', 'update', 'remove'])

export const nessieCalendarTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_calendar_list', title: 'List calendars kept in Nessie', effect: 'read', inputSchema: {},
    description: 'List the granting person’s calendars in the selected team: `calendars` kept in Nessie (the '
      + 'team’s, which every member reads and changes; a project’s, for people who can open the project; their '
      + 'own) and `accounts`, their own Google or Outlook accounts and whether each calendar can be read. '
      + '`canChange` says whether they may add events. Events come with nessie_calendar_get.',
    run: (context) => withCalendars(context, 'calendar_read', (calendars) => calendars.list(context.actorContext)),
  },
  {
    name: 'nessie_calendar_write', title: 'Create, rename or remove a Nessie calendar', effect: 'write',
    effectForInput: ({ action }) => action === 'remove' ? 'delete' : 'write',
    inputSchema: {
      action: CalendarActionSchema,
      calendarId: calendarId.optional(),
      kind: NessieCalendarKindSchema.optional().describe('For create: `team`, `project`, or `person`.'),
      name: z.string().trim().min(1).max(NESSIE_CALENDAR_NAME_MAX).optional()
        .describe('Name for create (team/project) or rename.'),
      projectId: z.string().uuid().optional().describe('The project, for a project calendar.'),
    },
    description: 'Create, rename or permanently remove a calendar kept in Nessie (`action`: create, rename or remove). '
      + 'remove deletes the calendar and all its events for good and uses the delete runner.',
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
      if (action === 'rename') {
        return calendars.rename(
          context.actorContext, calendarId.parse(input.calendarId),
          z.string().trim().min(1).max(NESSIE_CALENDAR_NAME_MAX).parse(input.name),
        )
      }
      return calendars.remove(context.actorContext, calendarId.parse(input.calendarId))
    }),
  },
  {
    name: 'nessie_calendar_event_write', title: 'Create, update or remove a Nessie calendar event', effect: 'write',
    effectForInput: ({ action }) => action === 'remove' ? 'delete' : 'write',
    inputSchema: {
      action: EventActionSchema,
      calendarId: calendarId.optional(),
      eventId: eventId.optional(),
      ...optionalEventShape,
    },
    description: 'Create (`calendarId` + event fields), replace (`eventId` + full event fields) or remove (`eventId`, '
      + 'delete runner) an event on a calendar kept in Nessie. Nothing is sent to external attendees.',
    run: (context, input) => withCalendars(context, 'calendar_write', async (calendars) => {
      const action = EventActionSchema.parse(input.action)
      if (action === 'remove') {
        return calendars.removeEvent(context.actorContext, eventId.parse(input.eventId))
      }
      const event = eventOf(input)
      if (!event.success) return { ok: false, message: EVENT_WORDS }
      if (action === 'create') {
        return calendars.createEvent(context.actorContext, calendarId.parse(input.calendarId), event.data)
      }
      return calendars.updateEvent(context.actorContext, eventId.parse(input.eventId), event.data)
    }),
  },
]
