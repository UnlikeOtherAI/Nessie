import type { AgentAccessScope } from '@prisma/client'
import {
  NESSIE_CALENDAR_NAME_MAX, NESSIE_EVENT_MAX_ATTENDEES, NessieCalendarCreateSchema, NessieCalendarKindSchema,
  NessieEventWriteSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import type { McpCalendarRuntime } from '../calendar-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/**
 * Calendars kept in Nessie through the MCP server
 * (docs/standards/nessie-calendars.md): the team's, a project's and the
 * granting person's own, and the events on them. Each tool calls the function
 * the `/api/v1/comms/calendars` routes call, as the person who approved the
 * credential. Their events are read with `nessie_calendar_get`.
 */

const calendarId = z.string().uuid().describe('A calendar id from nessie_calendar_list.')
const eventId = z.string().uuid()
  .describe('An event id from `calendars[].events` in nessie_calendar_get.')
const instant = (what: string) => z.string().datetime({ offset: true })
  .describe(`${what}, as an ISO 8601 instant with an offset, such as 2026-11-23T09:00:00+01:00.`)

const eventShape = {
  title: z.string().trim().min(1).max(500),
  start: instant('When it starts'),
  end: instant('When it ends'),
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

/** The event fields of a call, without the id that says which calendar or event it is. */
const eventOf = (input: Record<string, unknown>) => NessieEventWriteSchema.safeParse(Object.fromEntries(
  Object.entries(input).filter(([key]) => key !== 'calendarId' && key !== 'eventId')))
const EVENT_WORDS = 'Give a title, a start and a later end; attendees are user ids of the team.'

export const nessieCalendarTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_calendar_list', title: 'List calendars kept in Nessie', effect: 'read', inputSchema: {},
    description: 'List the granting person’s calendars in the selected team: `calendars` kept in Nessie (the '
      + 'team’s, which every member reads and changes; a project’s, for people who can open the project; their '
      + 'own) and `accounts`, their own Google or Outlook accounts and whether each calendar can be read. '
      + '`canChange` says whether they may add events. Events come with nessie_calendar_get.',
    run: (context) => withCalendars(context, 'calendar_read', (calendars) => {
      return calendars.list(context.actorContext)
    }),
  },
  {
    name: 'nessie_calendar_create', title: 'Create a calendar in Nessie', effect: 'write',
    inputSchema: {
      kind: NessieCalendarKindSchema.describe('`team`: for everyone in the team. `project`: for the people of one '
        + 'project. `person`: the granting person’s own, for somebody with no Google or Outlook calendar.'),
      name: z.string().trim().min(1).max(NESSIE_CALENDAR_NAME_MAX).optional()
        .describe('The name of a team or project calendar. A person’s own has none.'),
      projectId: z.string().uuid().optional().describe('The project, for a project calendar.'),
    },
    description: 'Create a calendar kept in Nessie. A person has at most one of their own in a team: asking again '
      + 'returns it. Creating a person’s own says their time is known from it, so they count in free time.',
    run: (context, input) => withCalendars(context, 'calendar_write', async (calendars) => {
      const parsed = NessieCalendarCreateSchema.safeParse(input.kind === 'person' ? { kind: 'person' } : input)
      if (!parsed.success) {
        return { ok: false, message: 'Give a kind; a team or project calendar needs a name, and a project one its projectId.' }
      }
      return calendars.create(context.actorContext, parsed.data)
    }),
  },
  {
    name: 'nessie_calendar_rename', title: 'Rename a calendar in Nessie', effect: 'write',
    inputSchema: { calendarId, name: z.string().trim().min(1).max(NESSIE_CALENDAR_NAME_MAX) },
    description: 'Rename a team or project calendar the granting person may change.',
    run: (context, input) => withCalendars(context, 'calendar_write', (calendars) => calendars.rename(
      context.actorContext, calendarId.parse(input.calendarId),
      z.string().trim().min(1).max(NESSIE_CALENDAR_NAME_MAX).parse(input.name))),
  },
  {
    name: 'nessie_calendar_remove', title: 'Remove a calendar from Nessie', effect: 'delete',
    inputSchema: { calendarId },
    description: 'Remove a calendar kept in Nessie and every event on it. This cannot be undone: do it only when '
      + 'the person asked for exactly this calendar to go.',
    run: (context, input) => withCalendars(context, 'calendar_write', (calendars) =>
      calendars.remove(context.actorContext, calendarId.parse(input.calendarId))),
  },
  {
    name: 'nessie_calendar_event_create', title: 'Add an event to a calendar in Nessie', effect: 'write',
    inputSchema: { calendarId, ...eventShape },
    description: 'Add an event to a calendar kept in Nessie. It takes time only from the people it names '
      + '(`attendees`, or `everyone`), and nothing is sent to anybody: no invitation leaves Nessie. On a person’s '
      + 'own calendar it is that person’s time alone.',
    run: (context, input) => withCalendars(context, 'calendar_write', async (calendars) => {
      const event = eventOf(input)
      if (!event.success) return { ok: false, message: EVENT_WORDS }
      return calendars.createEvent(context.actorContext, calendarId.parse(input.calendarId), event.data)
    }),
  },
  {
    name: 'nessie_calendar_event_update', title: 'Change an event on a calendar in Nessie', effect: 'write',
    inputSchema: { eventId, ...eventShape },
    description: 'Replace an event on a calendar kept in Nessie: give the whole event as it should be. Read it '
      + 'first and change only what was asked.',
    run: (context, input) => withCalendars(context, 'calendar_write', async (calendars) => {
      const event = eventOf(input)
      if (!event.success) return { ok: false, message: EVENT_WORDS }
      return calendars.updateEvent(context.actorContext, eventId.parse(input.eventId), event.data)
    }),
  },
  {
    name: 'nessie_calendar_event_remove', title: 'Remove an event from a calendar in Nessie', effect: 'delete',
    inputSchema: { eventId },
    description: 'Remove one event from a calendar kept in Nessie.',
    run: (context, input) => withCalendars(context, 'calendar_write', (calendars) =>
      calendars.removeEvent(context.actorContext, eventId.parse(input.eventId))),
  },
]
