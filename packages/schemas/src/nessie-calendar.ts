import { z } from 'zod'

import { CalendarRepeatSchema } from './calendar-repeat.js'
import { ClientTaskReferenceSchema } from './client-tasks.js'
import { PersonColourSchema } from './person-settings.js'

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
/** The most people who may be named as a calendar's planners. */
export const NESSIE_CALENDAR_MAX_PLANNERS = 50
/** The most people one event names; "everyone" names the whole team without a list. */
export const NESSIE_EVENT_MAX_ATTENDEES = 100
/** The longest one event: a year. */
export const NESSIE_EVENT_MAX_DAYS = 366
/** The most vehicles, rooms and equipment one event takes. */
export const NESSIE_EVENT_MAX_BOOKABLES = 20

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

/** Who may change a team calendar: everybody in the team, or the people named here. */
export const NessieCalendarPlannersSchema = z.object({
  only: z.boolean(),
  userIds: z.array(z.string().uuid()).max(NESSIE_CALENDAR_MAX_PLANNERS),
}).strict()
export type NessieCalendarPlanners = z.infer<typeof NessieCalendarPlannersSchema>

export const NessieCalendarChangeSchema = z.object({
  name: name.optional(), planners: NessieCalendarPlannersSchema.optional(),
}).strict().refine((value) => value.name !== undefined || value.planners !== undefined, 'NOTHING_TO_CHANGE')
export type NessieCalendarChange = z.infer<typeof NessieCalendarChangeSchema>

/**
 * What an event is. All four are events of a calendar and take time from the
 * people they name in the same way:
 * - `event`: anything the calendar held before the others existed.
 * - `shift`: work at a time, with who, where and what for.
 * - `journey`: travel, on its own or beside the shift it belongs to.
 * - `block`: a person's own time set aside for something, usually a ticket.
 */
export const NESSIE_EVENT_KINDS = ['event', 'shift', 'journey', 'block'] as const
export const NessieEventKindSchema = z.enum(NESSIE_EVENT_KINDS)
export type NessieEventKind = z.infer<typeof NessieEventKindSchema>

export const CalendarBookableKindSchema = z.enum(['vehicle', 'equipment', 'room'])
export type CalendarBookableKind = z.infer<typeof CalendarBookableKindSchema>

const DAY_MS = 24 * 60 * 60 * 1000
const id = z.string().uuid()
const place = z.string().trim().max(500)

/**
 * One way of a shift's travel. It is kept as a journey beside the shift, which
 * follows the shift's time and people. `from` is where the way there starts,
 * and where the way back ends.
 */
export const NessieEventTravelSchema = z.object({
  minutes: z.number().int().min(1).max(24 * 60),
  fromPlaceId: id.nullable().default(null),
  fromLocation: place.nullable().default(null),
  /** Who drives; the rest of the shift's people travel too. */
  driverUserId: id.nullable().default(null),
  distanceKm: z.number().min(0).max(20_000).nullable().default(null),
}).strict()
export type NessieEventTravel = z.infer<typeof NessieEventTravelSchema>

/**
 * What an event says beyond its time and people. Every one of these left out
 * of a write keeps what the event already has, so a program that does not know
 * of a field never clears it; `null` clears it.
 */
const linkShape = {
  kind: NessieEventKindSchema.optional(),
  /** Seen only by people who may change the calendar, and nobody's time until it is published. */
  draft: z.boolean().optional(),
  projectId: id.nullable().optional(),
  taskId: id.nullable().optional(),
  /** A customer's record, by its CRM pointer. The customer's details stay in the CRM. */
  client: ClientTaskReferenceSchema.nullable().optional(),
  /** Where it is: one of the team's places. For a journey, where it goes. */
  placeId: id.nullable().optional(),
  /** Where a journey starts: a place, or words. */
  fromPlaceId: id.nullable().optional(),
  fromLocation: place.nullable().optional(),
  crewId: id.nullable().optional(),
  /** Who leads the shift, or drives the journey. */
  leadUserId: id.nullable().optional(),
  /** How many people the shift needs; more than are named leaves places open. */
  headcount: z.number().int().min(1).max(500).nullable().optional(),
  breakMinutes: z.number().int().min(0).max(600).nullable().optional(),
  distanceKm: z.number().min(0).max(20_000).nullable().optional(),
  bookableIds: z.array(id).max(NESSIE_EVENT_MAX_BOOKABLES).optional(),
  /** A shift's travel. Absent leaves it as it is; a way that is null has none. */
  travel: z.object({
    there: NessieEventTravelSchema.nullable(), back: NessieEventTravelSchema.nullable(),
  }).strict().optional(),
  /** Makes the rest of a series from this event on; null ends the series with it. */
  repeat: CalendarRepeatSchema.nullable().optional(),
}

type Span = { start?: string | undefined; end?: string | undefined }
const spanIsSound = (value: Span, context: z.RefinementCtx): void => {
  if (value.start === undefined || value.end === undefined) return
  const span = Date.parse(value.end) - Date.parse(value.start)
  if (!(span > 0)) {
    context.addIssue({ code: 'custom', message: 'An event must end after it starts.', path: ['end'] })
  } else if (span > NESSIE_EVENT_MAX_DAYS * DAY_MS) {
    context.addIssue({ code: 'custom', message: `An event is at most ${NESSIE_EVENT_MAX_DAYS} days.`, path: ['end'] })
  }
}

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
  location: place.optional(),
  notes: z.string().trim().max(20_000).optional(),
  away: z.boolean().default(false),
  everyone: z.boolean().default(false),
  attendees: z.array(id).max(NESSIE_EVENT_MAX_ATTENDEES).default([]),
  ...linkShape,
}).strict().superRefine(spanIsSound)
export type NessieEventWrite = z.infer<typeof NessieEventWriteSchema>

/** Which events of a series a change reaches: this one, this and later ones, or all. */
export const NessieEventScopeSchema = z.enum(['one', 'following', 'all'])
export type NessieEventScope = z.infer<typeof NessieEventScopeSchema>

/**
 * A part of an event: what is left out stays. With `scope`, a change of time
 * moves every event it reaches by the same number of days, to the same time of
 * day, for the same length.
 */
export const NessieEventPatchSchema = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  start: z.string().datetime({ offset: true }).optional(),
  end: z.string().datetime({ offset: true }).optional(),
  allDay: z.boolean().optional(),
  location: place.nullable().optional(),
  notes: z.string().trim().max(20_000).nullable().optional(),
  away: z.boolean().optional(),
  everyone: z.boolean().optional(),
  attendees: z.array(id).max(NESSIE_EVENT_MAX_ATTENDEES).optional(),
  /** Move it to another calendar its reader may change. */
  calendarId: id.optional(),
  ...linkShape,
  scope: NessieEventScopeSchema.default('one'),
}).strict().superRefine(spanIsSound)
export type NessieEventPatch = z.infer<typeof NessieEventPatchSchema>

/** What a named person answered, and when they started and finished. */
export const NessieEventAnswerSchema = z.object({
  userId: z.string(),
  answer: z.enum(['accepted', 'declined']).nullable(),
  note: z.string().optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
}).strict()
export type NessieEventAnswer = z.infer<typeof NessieEventAnswerSchema>

export const NessieEventPlaceSchema = z.object({ id: z.string(), name: z.string(), address: z.string() }).strict()
export type NessieEventPlace = z.infer<typeof NessieEventPlaceSchema>

/**
 * One event of a calendar kept in Nessie, as this reader sees it. What it is
 * linked to comes with its name, and only where the reader may open it: a
 * project or ticket they cannot open is left out, never named.
 */
export const NessieCalendarEventSchema = z.object({
  id: z.string(),
  calendarId: z.string(),
  kind: NessieEventKindSchema.default('event'),
  draft: z.literal(true).optional(),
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
  project: z.object({ id: z.string(), name: z.string() }).strict().optional(),
  task: z.object({
    id: z.string(), title: z.string(), number: z.number().nullable(), projectId: z.string().nullable(),
    done: z.boolean(),
  }).strict().optional(),
  client: ClientTaskReferenceSchema.optional(),
  place: NessieEventPlaceSchema.optional(),
  fromPlace: NessieEventPlaceSchema.optional(),
  fromLocation: z.string().optional(),
  crew: z.object({ id: z.string(), name: z.string(), colour: PersonColourSchema.nullable() }).strict().optional(),
  /** Who leads the shift, or drives the journey. */
  leadUserId: z.string().optional(),
  headcount: z.number().optional(),
  breakMinutes: z.number().optional(),
  distanceKm: z.number().optional(),
  bookables: z.array(z.object({
    id: z.string(), name: z.string(), kind: CalendarBookableKindSchema,
  }).strict()).optional(),
  /** The shift a journey belongs to, and which way it goes. */
  shiftId: z.string().optional(),
  leg: z.enum(['there', 'back']).optional(),
  /** Events made by one repeat share it. */
  seriesId: z.string().optional(),
  repeat: CalendarRepeatSchema.optional(),
  answers: z.array(NessieEventAnswerSchema).optional(),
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
  /** The team's one calendar for shifts, made with the first of them. */
  schedule: z.literal(true).optional(),
  /** Present where only named planners may change it. */
  planners: NessieCalendarPlannersSchema.optional(),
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
