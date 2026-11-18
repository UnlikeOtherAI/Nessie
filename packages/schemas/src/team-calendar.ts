import { z } from 'zod'

import { PersonColourSchema } from './person-settings.js'

/**
 * What the people in a team see of a person's connected calendar there, and
 * the one read that shows it: the team's week.
 * See docs/standards/team-calendar.md.
 */

/** The person's own choice, in the settings cascade at the personal level. */
export const CALENDAR_VISIBILITY_SETTING_KEY = 'calendar.teamVisibility'

export const CalendarVisibilitySchema = z.enum(['everything', 'busy', 'nothing'])
export type CalendarVisibility = z.infer<typeof CalendarVisibilitySchema>

/** A person who never chose shows teammates that they are busy, nothing more. */
export const DEFAULT_CALENDAR_VISIBILITY: CalendarVisibility = 'busy'

/**
 * Read a stored choice. No row is the default; a row that is there but does
 * not parse shows nothing, so a corrupted value can never widen what is shown.
 */
export const parseCalendarVisibility = (stored: unknown, present: boolean): CalendarVisibility => {
  if (!present) return DEFAULT_CALENDAR_VISIBILITY
  const parsed = CalendarVisibilitySchema.safeParse(stored)
  return parsed.success ? parsed.data : 'nothing'
}

/** The longest range one read covers: a week view, with room for a month. */
export const TEAM_CALENDAR_MAX_RANGE_DAYS = 31

export const TeamCalendarQuerySchema = z.object({
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
}).strict().superRefine((value, context) => {
  const from = Date.parse(value.from)
  const to = Date.parse(value.to)
  if (!(to > from)) {
    context.addIssue({ code: 'custom', message: 'The range must end after it starts.', path: ['to'] })
  } else if (to - from > TEAM_CALENDAR_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
    context.addIssue({ code: 'custom', message: `The range is at most ${TEAM_CALENDAR_MAX_RANGE_DAYS} days.`, path: ['to'] })
  }
})
export type TeamCalendarQuery = z.infer<typeof TeamCalendarQuerySchema>

/**
 * One event as the reader may see it. `start` and `end` are instants, or dates
 * (`YYYY-MM-DD`, end exclusive) for an all-day event. `title` and `location`
 * are present only where the owner shows everything, or the reader is the
 * owner; a busy block carries times alone.
 */
export const TeamCalendarEventSchema = z.object({
  id: z.string(),
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  title: z.string().optional(),
  location: z.string().optional(),
}).strict()
export type TeamCalendarEvent = z.infer<typeof TeamCalendarEventSchema>

/**
 * Where a person's calendar stands, as the reader may know it.
 * - `connected`: read, and `events` is the week as the choice allows.
 * - `not_connected`: no calendar connected in this team.
 * - `needs_permission`: an account is connected without calendar permission
 *   (a Microsoft account connected for mail only, say). Told to the owner.
 * - `unavailable`: a calendar is connected but could not be read now. Never
 *   an empty week.
 * - `hidden`: the person shows the team nothing; nothing else is said.
 */
export const TeamCalendarStateSchema = z.enum([
  'connected', 'not_connected', 'needs_permission', 'unavailable', 'hidden',
])
export type TeamCalendarState = z.infer<typeof TeamCalendarStateSchema>

/** One of the reader's own accounts, so their row can offer the next step. */
export const TeamCalendarOwnConnectionSchema = z.object({
  id: z.string(),
  provider: z.enum(['google', 'microsoft']),
  account: z.string(),
  state: z.enum(['connected', 'needs_permission', 'needs_reauthorization', 'unavailable']),
}).strict()
export type TeamCalendarOwnConnection = z.infer<typeof TeamCalendarOwnConnectionSchema>

export const TeamCalendarPersonSchema = z.object({
  userId: z.string(),
  /** Read live from the team directory for this answer; never stored. */
  displayName: z.string().nullable(),
  self: z.boolean(),
  sharing: CalendarVisibilitySchema,
  /** The colour the person chose (`person.colour`); null when they chose none. */
  colour: PersonColourSchema.nullable(),
  calendar: TeamCalendarStateSchema,
  events: z.array(TeamCalendarEventSchema),
  /** The reader's own accounts; absent on everybody else's row. */
  connections: z.array(TeamCalendarOwnConnectionSchema).optional(),
}).strict()
export type TeamCalendarPerson = z.infer<typeof TeamCalendarPersonSchema>

/** A dated ticket the reader can see in the team, drawn in the week. */
export const TeamCalendarItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  due: z.string(),
  assigneeUserId: z.string().nullable(),
  done: z.boolean(),
  projectId: z.string().nullable(),
}).strict()
export type TeamCalendarItem = z.infer<typeof TeamCalendarItemSchema>

export const TeamCalendarWeekSchema = z.object({
  from: z.string(),
  to: z.string(),
  people: z.array(TeamCalendarPersonSchema),
  items: z.array(TeamCalendarItemSchema),
}).strict()
export type TeamCalendarWeek = z.infer<typeof TeamCalendarWeekSchema>
