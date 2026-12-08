import type { AgentAccessScope } from '@prisma/client'
import {
  CalendarVisibilitySchema, commonFreeTimeAnswer, MEETING_MAX_GUESTS, MeetingCreateSchema,
  TEAM_CALENDAR_MAX_PEOPLE, TEAM_CALENDAR_MAX_RANGE_DAYS, TeamCalendarQuerySchema, TeamCalendarWeekSchema,
  TimeOffEntrySchema, WorkingWeekDaysSchema, WorkingWeekSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import type { McpCalendarRuntime } from '../calendar-runtime.js'
import { nessieCalendarTools } from './nessie-calendars.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/**
 * The Calendar through the MCP server (docs/standards/paired-agents.md →
 * "Calendar"): the team's days as far as each person shows them, when people
 * are free together, the granting person's own working hours, time off and
 * what the team sees of their calendar, and a meeting on their own calendar.
 * Each tool calls the function the Calendar page's own control calls, as the
 * person who approved the credential, so a program sees and changes exactly
 * what that person does on the page.
 */

const instant = (what: string) => z.string().datetime({ offset: true })
  .describe(`${what}, as an ISO 8601 instant with an offset, such as 2026-11-23T09:00:00+01:00.`)

const withCalendar = async (
  context: McpToolContext,
  scope: AgentAccessScope,
  run: (calendar: McpCalendarRuntime) => Promise<unknown>,
): Promise<unknown> => {
  requireScope(context.scopes, scope)
  if (!context.calendar) return { error: 'The calendar is not available here.' }
  return run(context.calendar)
}

/** A refusal in words the program can act on, never an empty answer. */
const refused = (outcome: { message: string }, extra: Record<string, unknown> = {}) =>
  ({ error: outcome.message, ...extra })

export const calendarTools = (): McpToolDefinition[] => [...teamCalendarTools(), ...nessieCalendarTools()]

const teamCalendarTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_calendar_get', title: 'Read the team calendar', effect: 'read',
    description: 'Read the selected team’s days: one entry per person with their events as far as that person '
      + 'shows the team (title and guests, title only, busy time only, or nothing), their working hours and time '
      + 'off, and the tickets due. Events carrying the same `meeting` are one meeting on several people’s '
      + 'calendars. `calendars` are the calendars kept in Nessie (the team’s, a project’s, your own) with their '
      + 'events. `calendar` says when a person’s calendar is hidden, not connected or unreadable: never treat '
      + 'that as free. Pass `freeMinutes` to also get the times everyone who can be checked is working and free '
      + `together. At most ${TEAM_CALENDAR_MAX_RANGE_DAYS} days.`,
    inputSchema: {
      from: instant('The start of the range'),
      to: instant('The end of the range'),
      people: z.array(z.string().uuid()).min(1).max(TEAM_CALENDAR_MAX_PEOPLE).optional()
        .describe('Read only these people: user ids from `roster`. Omit to read everyone in the team.'),
      freeMinutes: z.number().int().min(5).max(24 * 60).optional()
        .describe('A meeting length in minutes: adds `freeTime`, the times the people read are free together.'),
    },
    run: (context, input) => withCalendar(context, 'calendar_read', async (calendar) => {
      const people = z.array(z.string().uuid()).min(1).max(TEAM_CALENDAR_MAX_PEOPLE).optional().parse(input.people)
      const freeMinutes = z.number().int().min(5).max(24 * 60).optional().parse(input.freeMinutes)
      const query = TeamCalendarQuerySchema.safeParse({
        from: input.from, to: input.to, ...(people ? { people: people.join(',') } : {}),
      })
      if (!query.success) {
        return { error: `Give \`from\` before \`to\`, at most ${TEAM_CALENDAR_MAX_RANGE_DAYS} days apart.` }
      }
      const outcome = await calendar.week(context.actorContext, {
        from: query.data.from, to: query.data.to,
        people: people ? [...new Set(people.map((id) => id.toLowerCase()))] : null,
      })
      if (!outcome.ok) return refused(outcome)
      const week = TeamCalendarWeekSchema.parse(outcome.week)
      return freeMinutes === undefined ? week : { ...week, freeTime: commonFreeTimeAnswer(week.people, {
        from: new Date(query.data.from), to: new Date(query.data.to), minutes: freeMinutes,
      }) }
    }),
  },
  {
    name: 'nessie_calendar_availability_get', title: 'Read your working hours and time off', effect: 'read',
    inputSchema: {},
    description: 'Read the granting person’s own time zone (`timeZone`: the zone, `setAtScope` user for their '
      + 'own, team or organization for a default, null for UTC, and whether it follows their device), their '
      + 'working hours in that zone, their time off (each stretch with the id that removes it) and what their '
      + 'team sees of their calendar.',
    run: (context) => withCalendar(context, 'calendar_read', (calendar) => calendar.availability(context.actorContext)),
  },
  {
    name: 'nessie_calendar_working_hours_set', title: 'Set your working hours', effect: 'write',
    inputSchema: { workingHours: z.object({
      days: WorkingWeekDaysSchema.describe('For each of mon to sun, `{ start, end }` as HH:MM or null for a day '
        + 'not worked. At least one working day.'),
      timeZone: z.string().optional().describe('Omit to keep the person’s time zone. A different zone, '
        + 'such as Europe/Prague, becomes their time zone.'),
    }).describe('The hours, in the person’s own time zone.') },
    description: 'Replace the granting person’s own working hours. The team sees them on the Calendar, and time '
      + 'outside them is never offered for a meeting. Read the current hours first and change only what was asked.',
    run: (context, input) => withCalendar(context, 'calendar_write', async (calendar) => {
      const given = z.object({ days: z.unknown(), timeZone: z.string().optional() }).safeParse(input.workingHours)
      const week = WorkingWeekSchema.safeParse({ days: given.success ? given.data.days : undefined })
      if (!given.success || !week.success) return { error: 'For each day worked, give a start and a later end.' }
      const outcome = await calendar.setWorkingHours(context.actorContext, { days: week.data.days,
        ...(given.data.timeZone ? { timeZone: given.data.timeZone } : {}) })
      if (!outcome.ok) return refused(outcome)
      return { workingHours: (await calendar.availability(context.actorContext)).workingHours }
    }),
  },
  {
    name: 'nessie_calendar_time_zone_set', title: 'Set your time zone', effect: 'write',
    inputSchema: { timeZone: z.string().min(1).max(100)
      .describe('An IANA time zone, such as Europe/Prague, America/New_York or UTC.') },
    description: 'Set the time zone the granting person keeps. Their working hours are in it, and their agents '
      + 'read times in it. It stays until they change it, also when their device is elsewhere. Set it only when '
      + 'they asked for exactly this.',
    run: (context, input) => withCalendar(context, 'calendar_write', async (calendar) => {
      const outcome = await calendar.setTimeZone(context.actorContext, z.string().min(1).max(100).parse(input.timeZone))
      return outcome.ok ? { timeZone: outcome.timeZone } : refused(outcome)
    }),
  },
  {
    name: 'nessie_calendar_time_off_add', title: 'Add time off', effect: 'write',
    inputSchema: { start: instant('When the time off starts'), end: instant('When it ends') },
    description: 'Mark the granting person away between two instants. The team sees "Away" for that time and '
      + 'nothing more; it is kept in Nessie and changes nothing in the person’s calendar account.',
    run: (context, input) => withCalendar(context, 'calendar_write', async (calendar) => {
      const stretch = TimeOffEntrySchema.safeParse({ id: 'pending', start: input.start, end: input.end })
      if (!stretch.success) return { error: 'Time off ends after it starts and lasts at most a year.' }
      const { start, end } = stretch.data
      const outcome = await calendar.addTimeOff(context.actorContext, { start, end })
      return outcome.ok ? { added: outcome.entry } : refused(outcome)
    }),
  },
  {
    name: 'nessie_calendar_time_off_remove', title: 'Remove time off', effect: 'delete',
    inputSchema: { id: z.string().min(6).max(40)
      .describe('The stretch’s id from nessie_calendar_availability_get.') },
    description: 'Remove one stretch of the granting person’s own time off by its id.',
    run: (context, input) => withCalendar(context, 'calendar_write', async (calendar) => {
      const id = z.string().min(6).max(40).parse(input.id)
      const outcome = await calendar.removeTimeOff(context.actorContext, id)
      return outcome.ok ? { removed: id } : refused(outcome)
    }),
  },
  {
    name: 'nessie_calendar_sharing_set', title: 'Choose what your team sees of your calendar', effect: 'write',
    inputSchema: { sharing: CalendarVisibilitySchema.describe('`guests`: titles, places and who each event is '
      + 'with. `everything`: titles and places. `busy`: only that the time is taken. `nothing`: nothing.') },
    description: 'Change what the granting person’s team sees of their connected calendar. It is that person’s '
      + 'own choice and nobody else’s: set it only when they asked for exactly this.',
    run: (context, input) => withCalendar(context, 'calendar_write', async (calendar) => {
      const sharing = CalendarVisibilitySchema.parse(input.sharing)
      const outcome = await calendar.setSharing(context.actorContext, sharing)
      return outcome.ok ? { sharing } : refused(outcome)
    }),
  },
  {
    name: 'nessie_calendar_meeting_create', title: 'Schedule a meeting', effect: 'write', openWorld: true,
    inputSchema: {
      title: z.string().trim().min(1).max(500),
      start: instant('When the meeting starts'),
      end: instant('When it ends'),
      guests: z.array(z.string().trim().email().max(320)).max(MEETING_MAX_GUESTS)
        .describe('The guests’ email addresses. The person’s calendar sends each one an invitation.'),
      location: z.string().trim().max(500).optional(),
      description: z.string().trim().max(20_000).optional(),
    },
    description: 'Create one event on the granting person’s own connected calendar and invite the guests: their '
      + 'calendar account sends the invitations at once, and nobody else’s calendar is written. Find a time with '
      + 'nessie_calendar_get and `freeMinutes` first, and confirm the title, time and guests with the person. '
      + 'A result that says the calendar did not confirm may still have created the meeting: do not call again '
      + 'until the calendar has been read.',
    run: (context, input) => withCalendar(context, 'calendar_write', async (calendar) => {
      const meeting = MeetingCreateSchema.safeParse(input)
      if (!meeting.success) return { error: 'Give a title, a start, a later end and the guests’ email addresses.' }
      const outcome = await calendar.schedule(context.actorContext, meeting.data)
      if (outcome.ok) return outcome.created
      return refused(outcome, outcome.reason === 'not_writable' ? { reason: outcome.refusal }
        : outcome.reason === 'unconfirmed' ? { outcome: 'unknown' } : {})
    }),
  },
]
