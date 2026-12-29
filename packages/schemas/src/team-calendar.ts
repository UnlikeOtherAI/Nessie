import { z } from 'zod'

import { NessieCalendarEventSchema, NessieCalendarSchema, NessieEventKindSchema } from './nessie-calendar.js'
import { PersonColourSchema } from './person-settings.js'
import { WorkingHoursSchema } from './working-hours.js'

/**
 * What the people in a team see of a person's connected calendar there, and
 * the one read that shows it: the team's week.
 * See docs/standards/team-calendar.md.
 */

/** The person's own choice, in the settings cascade at the personal level. */
export const CALENDAR_VISIBILITY_SETTING_KEY = 'calendar.teamVisibility'

/**
 * From the most shown to the least: `guests` is everything and who each
 * event is with; `everything` is title, time and place; `busy` is time alone;
 * `nothing` is nothing. `guests` is a level of its own, so a person who chose
 * `everything` before it existed shows nobody's name without choosing to.
 */
export const CalendarVisibilitySchema = z.enum(['guests', 'everything', 'busy', 'nothing'])
export type CalendarVisibility = z.infer<typeof CalendarVisibilitySchema>

/** The most guests one event names; a longer list is cut and says how many more. */
export const TEAM_CALENDAR_MAX_GUESTS = 20

/** What a guest answered. `pending` is no answer yet. */
export const GuestReplySchema = z.enum(['accepted', 'declined', 'tentative', 'pending'])
export type GuestReply = z.infer<typeof GuestReplySchema>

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

/** The longest range one read covers: the six whole weeks a month is drawn in. */
export const TEAM_CALENDAR_MAX_RANGE_DAYS = 42
/** That range in time: local days, so one of them may be an hour longer when the clocks go back. */
export const TEAM_CALENDAR_MAX_RANGE_MS = (TEAM_CALENDAR_MAX_RANGE_DAYS * 24 + 1) * 60 * 60 * 1000

/** The most people one read can be narrowed to by name. */
export const TEAM_CALENDAR_MAX_PEOPLE = 100

const USER_ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const PEOPLE_LIST = new RegExp(`^${USER_ID}(,${USER_ID})*$`, 'iu')

export const TeamCalendarQuerySchema = z.object({
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
  /**
   * Narrow the read to these people: user ids, comma-separated. Absent means
   * everyone in the team. Only the named people's calendars are read; the
   * roster still names everybody, so the page can offer them.
   */
  people: z.string().regex(PEOPLE_LIST).optional(),
}).strict().superRefine((value, context) => {
  if (value.people && value.people.split(',').length > TEAM_CALENDAR_MAX_PEOPLE) {
    context.addIssue({ code: 'custom', message: `At most ${TEAM_CALENDAR_MAX_PEOPLE} people.`, path: ['people'] })
  }
  const from = Date.parse(value.from)
  const to = Date.parse(value.to)
  if (!(to > from)) {
    context.addIssue({ code: 'custom', message: 'The range must end after it starts.', path: ['to'] })
  } else if (to - from > TEAM_CALENDAR_MAX_RANGE_MS) {
    context.addIssue({ code: 'custom', message: `The range is at most ${TEAM_CALENDAR_MAX_RANGE_DAYS} days.`, path: ['to'] })
  }
})
export type TeamCalendarQuery = z.infer<typeof TeamCalendarQuerySchema>

/** The people a query names, lower-cased and without repeats; null when it names nobody. */
export const teamCalendarPeopleOf = (query: Pick<TeamCalendarQuery, 'people'>): string[] | null =>
  query.people ? [...new Set(query.people.toLowerCase().split(','))] : null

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
  /**
   * Time the owner marked free at the provider: drawn where the reader may
   * see the event, never counted as busy. A busy block never carries it,
   * because free time is left out of "only busy" altogether.
   */
  free: z.literal(true).optional(),
  /**
   * Out of office at the provider (Google's out-of-office event, Microsoft's
   * "away" status): the person is away, not in a meeting. Carried on a busy
   * block too, because being away is what its owner meant others to know.
   */
  away: z.literal(true).optional(),
  /**
   * Who the event is with, by address, without the owner: present only where
   * the owner shows guests, or the reader is the owner. `moreGuests` counts
   * the ones left out of a long list.
   */
  guests: z.array(z.string()).max(TEAM_CALENDAR_MAX_GUESTS).optional(),
  moreGuests: z.number().int().positive().optional(),
  /** What each guest answered, in the order of `guests`: present with them, and only then. */
  guestReplies: z.array(GuestReplySchema).max(TEAM_CALENDAR_MAX_GUESTS).optional(),
  /**
   * The event has a video link, or its place is a link: it is held online.
   * Present only where the title is shown.
   */
  online: z.literal(true).optional(),
  /**
   * For an event of a calendar kept in Nessie, shown with its title: the
   * teammates it takes time from, by user id; `everyone` when it names the
   * whole team.
   */
  people: z.array(z.string()).max(100).optional(),
  everyone: z.literal(true).optional(),
  /**
   * For an event of a calendar kept in Nessie, shown with its title: the event
   * itself, so it can be opened, what kind it is, and which way a shift's
   * journey goes: it is named after its shift. Never on a busy block.
   */
  eventId: z.string().optional(),
  kind: NessieEventKindSchema.optional(),
  leg: z.enum(['there', 'back']).optional(),
  /**
   * One meeting on more than one person's row in this answer: events carrying
   * the same `meeting` are one meeting. Present only on an event shown with
   * its title, and only when another person's row shows it with its title
   * too, so it says nothing the two rows do not already say side by side. The
   * value is made for this answer and names nothing at the provider.
   */
  meeting: z.string().optional(),
}).strict()
export type TeamCalendarEvent = z.infer<typeof TeamCalendarEventSchema>

/**
 * Time a person marked themselves away, here in Nessie (`person.timeOff`,
 * time-off.ts). `id` is present on the reader's own row only: it names the
 * stretch in its owner's list.
 */
export const TeamCalendarTimeOffSchema = z.object({
  id: z.string().optional(),
  start: z.string(),
  end: z.string(),
}).strict()
export type TeamCalendarTimeOff = z.infer<typeof TeamCalendarTimeOffSchema>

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
  /**
   * The hours the person works, in their own zone; null when they set none.
   * Shown whatever they show of their calendar: they wrote it for the team.
   */
  workingHours: WorkingHoursSchema.nullable(),
  /** Time the person marked themselves away here, in the range. Shown as the hours are. */
  timeOff: z.array(TeamCalendarTimeOffSchema),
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

/**
 * A person of the team as the people filter names them: who they are and
 * their colour, nothing of their calendar. Everybody on the roster is listed,
 * whoever the read was narrowed to.
 */
export const TeamCalendarRosterPersonSchema = z.object({
  userId: z.string(),
  displayName: z.string().nullable(),
  self: z.boolean(),
  colour: PersonColourSchema.nullable(),
}).strict()
export type TeamCalendarRosterPerson = z.infer<typeof TeamCalendarRosterPersonSchema>

export const TeamCalendarWeekSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** The team's current people, the reader first. */
  roster: z.array(TeamCalendarRosterPersonSchema),
  /** The people whose calendars were read: everyone, or those the query named. */
  people: z.array(TeamCalendarPersonSchema),
  items: z.array(TeamCalendarItemSchema),
  /**
   * The calendars kept in Nessie that the reader may read in this team (the
   * team's, the projects' they can open, their own), with their events in the
   * range. Absent in an answer from before they existed.
   */
  calendars: z.array(NessieCalendarSchema).default([]),
  /**
   * Every published event of a calendar kept in Nessie that takes the
   * reader's own time, whole, whether or not they can read the calendar it is
   * on: a person named on something may always read it.
   */
  mine: z.array(NessieCalendarEventSchema).default([]),
}).strict()
export type TeamCalendarWeek = z.infer<typeof TeamCalendarWeekSchema>

/**
 * A meeting created from the Calendar page: one event on the organiser's own
 * calendar, with the others as guests by address. The provider sends the
 * invitations; nobody else's calendar is written.
 */
export const MEETING_MAX_GUESTS = 100

export const MeetingCreateSchema = z.object({
  title: z.string().trim().min(1).max(500),
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }),
  guests: z.array(z.string().trim().email().max(320)).max(MEETING_MAX_GUESTS),
  location: z.string().trim().max(500).optional(),
  description: z.string().trim().max(20_000).optional(),
}).strict().superRefine((value, context) => {
  if (!(Date.parse(value.end) > Date.parse(value.start))) {
    context.addIssue({ code: 'custom', message: 'The meeting must end after it starts.', path: ['end'] })
  }
})
export type MeetingCreate = z.infer<typeof MeetingCreateSchema>

export const MeetingCreatedSchema = z.object({
  id: z.string(),
  provider: z.enum(['google', 'microsoft']),
  /** How many guests the provider was asked to invite. */
  invited: z.number().int().nonnegative(),
}).strict()
export type MeetingCreated = z.infer<typeof MeetingCreatedSchema>

/**
 * Why the organiser's calendar cannot take the meeting, as the remedy the
 * dialog offers: connect a calendar, allow changes on it, sign in again, or
 * (two calendars that both could) choose in Settings.
 */
export const MeetingRefusalSchema = z.enum(['not_connected', 'needs_permission', 'needs_reauthorization', 'ambiguous'])
export type MeetingRefusal = z.infer<typeof MeetingRefusalSchema>

/** Only the organiser's setup, independent of which people's calendars are on screen. */
export const MeetingAccessSchema = z.object({
  refusal: MeetingRefusalSchema.or(z.literal('no_provider')).nullable(),
}).strict()
export type MeetingAccess = z.infer<typeof MeetingAccessSchema>
