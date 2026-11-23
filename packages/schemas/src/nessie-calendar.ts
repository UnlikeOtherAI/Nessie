import { z } from 'zod'

/**
 * Calendars kept in Nessie (docs/standards/nessie-calendars.md): a person's
 * own, the team's, or a project's. One kind of calendar with one owner each;
 * who reads and changes it is the rule its owner already has.
 */

export const NessieCalendarKindSchema = z.enum(['person', 'team', 'project'])
export type NessieCalendarKind = z.infer<typeof NessieCalendarKindSchema>

export const NESSIE_CALENDAR_NAME_MAX = 80
/** The most team and project calendars one team keeps. */
export const NESSIE_CALENDAR_MAX_PER_TEAM = 50
/** The most people one event names; "everyone" names the whole team without a list. */
export const NESSIE_EVENT_MAX_ATTENDEES = 100
/** The longest one event: a year. */
export const NESSIE_EVENT_MAX_DAYS = 366

const name = z.string().trim().min(1).max(NESSIE_CALENDAR_NAME_MAX)

/**
 * A person's own calendar has no name of its own (it is theirs) and exists at
 * most once in a team. A team's and a project's are named.
 */
export const NessieCalendarCreateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('person') }).strict(),
  z.object({ kind: z.literal('team'), name }).strict(),
  z.object({ kind: z.literal('project'), name, projectId: z.string().uuid() }).strict(),
])
export type NessieCalendarCreate = z.infer<typeof NessieCalendarCreateSchema>

export const NessieCalendarRenameSchema = z.object({ name }).strict()

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * An event as it is written. It takes time only from the people it names:
 * `attendees` (user ids of the team), or the whole team when `everyone` is
 * set. `away` says those people are away for it (a holiday), not in a meeting.
 * `allDay` is how it is shown; `start` and `end` are still instants.
 */
export const NessieEventWriteSchema = z.object({
  title: z.string().trim().min(1).max(500),
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }),
  allDay: z.boolean().default(false),
  location: z.string().trim().max(500).optional(),
  notes: z.string().trim().max(20_000).optional(),
  away: z.boolean().default(false),
  everyone: z.boolean().default(false),
  attendees: z.array(z.string().uuid()).max(NESSIE_EVENT_MAX_ATTENDEES).default([]),
}).strict().superRefine((value, context) => {
  const span = Date.parse(value.end) - Date.parse(value.start)
  if (!(span > 0)) {
    context.addIssue({ code: 'custom', message: 'An event must end after it starts.', path: ['end'] })
  } else if (span > NESSIE_EVENT_MAX_DAYS * DAY_MS) {
    context.addIssue({ code: 'custom', message: `An event is at most ${NESSIE_EVENT_MAX_DAYS} days.`, path: ['end'] })
  }
})
export type NessieEventWrite = z.infer<typeof NessieEventWriteSchema>

/** One event of a calendar kept in Nessie, as a reader of that calendar sees it. */
export const NessieCalendarEventSchema = z.object({
  id: z.string(),
  calendarId: z.string(),
  title: z.string(),
  start: z.string(),
  end: z.string(),
  allDay: z.boolean(),
  location: z.string().optional(),
  notes: z.string().optional(),
  away: z.boolean(),
  everyone: z.boolean(),
  /** The people it takes time from, as user ids of the team. */
  attendees: z.array(z.string()),
}).strict()
export type NessieCalendarEvent = z.infer<typeof NessieCalendarEventSchema>

/**
 * A calendar the reader may read. `mine` marks the reader's own personal
 * calendar; `canChange` says whether they may add to it, rename or remove it.
 * `events` are those in the range asked for; a list of calendars with no
 * range carries none.
 */
export const NessieCalendarSchema = z.object({
  id: z.string(),
  kind: NessieCalendarKindSchema,
  /** A team's or a project's own name; null for a person's, which is named by its owner. */
  name: z.string().nullable(),
  projectId: z.string().nullable(),
  mine: z.boolean(),
  canChange: z.boolean(),
  events: z.array(NessieCalendarEventSchema),
}).strict()
export type NessieCalendar = z.infer<typeof NessieCalendarSchema>

/**
 * One of the reader's own provider accounts that holds (or could hold) a
 * calendar in this team: which account it is and whether it can be read.
 * Nobody else's accounts are ever listed.
 */
export const CalendarAccountSchema = z.object({
  id: z.string(),
  provider: z.enum(['google', 'microsoft']),
  account: z.string(),
  state: z.enum(['connected', 'needs_permission', 'needs_reauthorization']),
}).strict()
export type CalendarAccount = z.infer<typeof CalendarAccountSchema>

/**
 * Everything the reader's Calendars list names: their own provider accounts
 * and the calendars kept in Nessie they may read.
 */
export const NessieCalendarListSchema = z.object({
  accounts: z.array(CalendarAccountSchema),
  calendars: z.array(NessieCalendarSchema),
}).strict()
export type NessieCalendarList = z.infer<typeof NessieCalendarListSchema>
