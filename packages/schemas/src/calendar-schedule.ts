import { z } from 'zod'

import { ClientTaskReferenceSchema } from './client-tasks.js'
import {
  CalendarBookableKindSchema, NESSIE_EVENT_MAX_ATTENDEES, NESSIE_EVENT_MAX_BOOKABLES, NessieCalendarEventSchema,
  NessieCalendarKindSchema, NessieCalendarSchema,
} from './nessie-calendar.js'
import { PersonColourSchema } from './person-settings.js'
import { CalendarTravelTimeSchema, ScheduleCheckSchema } from './schedule-checks.js'
import { TEAM_CALENDAR_MAX_RANGE_DAYS, TEAM_CALENDAR_MAX_RANGE_MS, TeamCalendarRosterPersonSchema } from './team-calendar.js'
import { WorkingHoursSchema } from './working-hours.js'

/**
 * Planning a team's work (docs/standards/nessie-calendars.md → "Shifts"): the
 * crews, places, vehicles and equipment a team keeps, the read the Shifts page
 * draws, and what a person does with a shift they are on.
 */

/** The most crews, places, or vehicles and equipment one team keeps, each counted alone. */
export const CALENDAR_RESOURCES_MAX_PER_TEAM = 500

const id = z.string().uuid()
const name = z.string().trim().min(1).max(120)
const notes = z.string().trim().max(5_000)

/** People who work together. Putting a crew on a shift names its people on it. */
export const CalendarCrewWriteSchema = z.object({
  name,
  colour: PersonColourSchema.nullable().default(null),
  members: z.array(id).max(NESSIE_EVENT_MAX_ATTENDEES).default([]),
  leadUserId: id.nullable().default(null),
  /** Where the crew sets out from. */
  placeId: id.nullable().default(null),
  /** What the crew usually takes. */
  bookableIds: z.array(id).max(NESSIE_EVENT_MAX_BOOKABLES).default([]),
  notes: notes.default(''),
}).strict()
export type CalendarCrewWrite = z.infer<typeof CalendarCrewWriteSchema>
export const CalendarCrewSchema = z.object({
  id: z.string(), name: z.string(), colour: PersonColourSchema.nullable(), members: z.array(z.string()),
  leadUserId: z.string().nullable(), placeId: z.string().nullable(), bookableIds: z.array(z.string()),
  notes: z.string(),
}).strict()
export type CalendarCrew = z.infer<typeof CalendarCrewSchema>

/** Somewhere the team works or sets out from: a site, a customer's building, a depot. */
export const CalendarPlaceWriteSchema = z.object({
  name, address: z.string().trim().max(500).default(''),
  /** What somebody needs to know to get in: a gate code, who to ask for, where to park. */
  notes: notes.default(''),
}).strict()
export type CalendarPlaceWrite = z.infer<typeof CalendarPlaceWriteSchema>
export const CalendarPlaceSchema = z.object({
  id: z.string(), name: z.string(), address: z.string(), notes: z.string(),
}).strict()
export type CalendarPlace = z.infer<typeof CalendarPlaceSchema>

/** A thing only one shift can have at a time. */
export const CalendarBookableWriteSchema = z.object({
  kind: CalendarBookableKindSchema, name,
  /** What tells it apart: a number plate, a serial number, a floor. */
  detail: z.string().trim().max(200).default(''),
  /** How many people it carries or holds; null when that does not matter. */
  seats: z.number().int().min(1).max(500).nullable().default(null),
  notes: notes.default(''),
}).strict()
export type CalendarBookableWrite = z.infer<typeof CalendarBookableWriteSchema>
export const CalendarBookableSchema = z.object({
  id: z.string(), kind: CalendarBookableKindSchema, name: z.string(), detail: z.string(),
  seats: z.number().nullable(), notes: z.string(),
}).strict()
export type CalendarBookable = z.infer<typeof CalendarBookableSchema>

/** A change to one of the three: what is left out stays. */
export const CalendarCrewPatchSchema = CalendarCrewWriteSchema.partial()
export type CalendarCrewPatch = z.infer<typeof CalendarCrewPatchSchema>
export const CalendarPlacePatchSchema = CalendarPlaceWriteSchema.partial()
export type CalendarPlacePatch = z.infer<typeof CalendarPlacePatchSchema>
export const CalendarBookablePatchSchema = CalendarBookableWriteSchema.partial()
export type CalendarBookablePatch = z.infer<typeof CalendarBookablePatchSchema>

const instant = z.string().datetime({ offset: true })
const rangeIsSound = (value: { from: string; to: string }, context: z.RefinementCtx): void => {
  const span = Date.parse(value.to) - Date.parse(value.from)
  if (!(span > 0)) {
    context.addIssue({ code: 'custom', message: 'The range must end after it starts.', path: ['to'] })
  } else if (span > TEAM_CALENDAR_MAX_RANGE_MS) {
    context.addIssue({ code: 'custom', message: `The range is at most ${TEAM_CALENDAR_MAX_RANGE_DAYS} days.`, path: ['to'] })
  }
}
export const CalendarScheduleQuerySchema = z.object({ from: instant, to: instant }).strict().superRefine(rangeIsSound)

export const CalendarSchedulePersonSchema = TeamCalendarRosterPersonSchema.extend({
  workingHours: WorkingHoursSchema.nullable(),
  /** Time they marked themselves away. Holidays are events of a calendar that name them. */
  timeOff: z.array(z.object({ start: z.string(), end: z.string() }).strict()),
}).strict()
export type CalendarSchedulePerson = z.infer<typeof CalendarSchedulePersonSchema>

/**
 * A range of the team's planned work. No connected calendar is asked, so it
 * answers at once; what people's own calendars add is the team week's to say.
 * Drafts are in it for a reader who may change the calendar they are on.
 */
export const CalendarScheduleSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** Whether the reader may plan: change the calendar the team's shifts are on. */
  canPlan: z.boolean(),
  /** The calendar shifts go on; null until the first one is made. */
  scheduleCalendarId: z.string().nullable(),
  people: z.array(CalendarSchedulePersonSchema),
  calendars: z.array(NessieCalendarSchema),
  /** Events that name the reader, on a calendar they cannot read. */
  mine: z.array(NessieCalendarEventSchema),
  crews: z.array(CalendarCrewSchema),
  places: z.array(CalendarPlaceSchema),
  bookables: z.array(CalendarBookableSchema),
  travel: z.array(CalendarTravelTimeSchema),
  checks: z.array(ScheduleCheckSchema),
  /** What a check is with outside the range: the evening before its first day, say. */
  against: z.array(NessieCalendarEventSchema),
}).strict()
export type CalendarSchedule = z.infer<typeof CalendarScheduleSchema>

/** Work as somebody is writing it down: enough of it to say what it would run into. Nothing is saved. */
export const CalendarTrySchema = z.object({
  /** The event being changed; left out for a new one. */
  eventId: id.optional(),
  kind: z.enum(['shift', 'journey']),
  start: instant,
  end: instant,
  allDay: z.boolean().default(false),
  everyone: z.boolean().default(false),
  attendees: z.array(id).max(NESSIE_EVENT_MAX_ATTENDEES).default([]),
  placeId: id.nullable().default(null),
  bookableIds: z.array(id).max(NESSIE_EVENT_MAX_BOOKABLES).default([]),
}).strict().superRefine(({ start, end }, context) => rangeIsSound({ from: start, to: end }, context))
export type CalendarTry = z.infer<typeof CalendarTrySchema>
export const CalendarTriedSchema = z.object({
  checks: z.array(ScheduleCheckSchema),
  /** The events the checks name, for what they are called and when they are. */
  events: z.array(NessieCalendarEventSchema),
}).strict()
export type CalendarTried = z.infer<typeof CalendarTriedSchema>

/** Publish what is a draft: everything in a range, or the events named. */
export const CalendarPublishSchema = z.union([
  z.object({ from: instant, to: instant }).strict().superRefine(rangeIsSound),
  z.object({ eventIds: z.array(id).min(1).max(1000) }).strict(),
])
export type CalendarPublish = z.infer<typeof CalendarPublishSchema>
export const CalendarPublishedSchema = z.object({
  published: z.number().int(), /** How many people were told. */ told: z.number().int(),
}).strict()
export type CalendarPublished = z.infer<typeof CalendarPublishedSchema>

/**
 * Copy a range's shifts, with their journeys, so that `from` lands on `onto`,
 * as drafts. Days are counted on the copier's clock, so times of day hold
 * across a clock change.
 */
export const CalendarCopySchema = z.object({ from: instant, to: instant, onto: instant }).strict()
  .superRefine(rangeIsSound)
export type CalendarCopy = z.infer<typeof CalendarCopySchema>
export const CalendarCopiedSchema = z.object({ copied: z.number().int() }).strict()

/** The named person's own answer. A decline leaves them named until a planner acts, and says so. */
export const NessieEventAnswerWriteSchema = z.object({
  answer: z.enum(['accepted', 'declined']).nullable(), note: z.string().trim().max(500).optional(),
}).strict()
export type NessieEventAnswerWrite = z.infer<typeof NessieEventAnswerWriteSchema>
export const NessieEventProgressWriteSchema = z.object({ progress: z.enum(['started', 'finished', 'reset']) }).strict()
export type NessieEventProgressWrite = z.infer<typeof NessieEventProgressWriteSchema>

const PersonNameSchema = z.object({
  userId: z.string(), displayName: z.string().nullable(), colour: PersonColourSchema.nullable(),
}).strict()

/** One event with everything it is linked to and everything the reader may do with it. */
export const NessieEventDetailSchema = z.object({
  event: NessieCalendarEventSchema,
  calendar: z.object({
    id: z.string(), kind: NessieCalendarKindSchema, name: z.string().nullable(), projectId: z.string().nullable(),
    mine: z.boolean(), schedule: z.boolean(),
    /** False when the event is shown only because it names the reader. */
    readable: z.boolean(),
  }).strict(),
  canChange: z.boolean(),
  canAnswer: z.boolean(),
  /** It needs people, and the reader is not on it. */
  canTake: z.boolean(),
  /** Everybody the event mentions who is in the team, by name. */
  people: z.array(PersonNameSchema),
  places: z.array(CalendarPlaceSchema),
  bookables: z.array(CalendarBookableSchema),
  /** A shift's journeys, in order. */
  journeys: z.array(NessieCalendarEventSchema),
  /** The shift a journey belongs to. */
  shift: NessieCalendarEventSchema.nullable(),
  series: z.object({
    count: z.number().int(), position: z.number().int(),
    previousId: z.string().nullable(), nextId: z.string().nullable(),
    lastStart: z.string(),
  }).strict().nullable(),
  checks: z.array(ScheduleCheckSchema),
  /** The other events its checks name. */
  against: z.array(NessieCalendarEventSchema),
  createdByUserId: z.string(),
  createdAt: z.string(),
  updatedByUserId: z.string().nullable(),
  updatedAt: z.string(),
  publishedAt: z.string().nullable(),
}).strict()
export type NessieEventDetail = z.infer<typeof NessieEventDetailSchema>

/** What one linked thing has planned: exactly one of the names, and which way in time. */
export const CalendarLinkedQuerySchema = z.object({
  project: id.optional(), task: id.optional(), place: id.optional(), crew: id.optional(), bookable: id.optional(),
  person: id.optional(),
  /** A CRM record, as `provider:objectId:recordId`. */
  record: z.string().min(5).max(500).optional(),
  when: z.enum(['ahead', 'past']).default('ahead'),
  cursor: id.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).strict().refine((value) => [
  value.project, value.task, value.place, value.crew, value.bookable, value.person, value.record,
].filter((entry) => entry !== undefined).length === 1, 'NAME_ONE_THING')
export type CalendarLinkedQuery = z.infer<typeof CalendarLinkedQuerySchema>
export const CalendarLinkedSchema = z.object({
  events: z.array(NessieCalendarEventSchema),
  /** The people the events name, for their faces. */
  people: z.array(PersonNameSchema),
  nextCursor: z.string().nullable(),
}).strict()
export type CalendarLinked = z.infer<typeof CalendarLinkedSchema>

/** A record as the linked query spells it, and back. The object and record ids may hold a colon-free slug only. */
export const calendarRecordKey = (reference: { provider: string; objectId: string; recordId: string }): string =>
  [reference.provider, encodeURIComponent(reference.objectId), encodeURIComponent(reference.recordId)].join(':')
export const parseCalendarRecordKey = (
  key: string,
): Pick<z.infer<typeof ClientTaskReferenceSchema>, 'provider' | 'objectId' | 'recordId'> | null => {
  const [provider, objectId, recordId, ...rest] = key.split(':')
  if (!provider || !objectId || !recordId || rest.length > 0) return null
  try {
    const parsed = ClientTaskReferenceSchema.pick({ provider: true, objectId: true, recordId: true })
      .safeParse({ provider, objectId: decodeURIComponent(objectId), recordId: decodeURIComponent(recordId) })
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
