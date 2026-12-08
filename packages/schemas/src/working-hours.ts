import { z } from 'zod'

import { isTimeZoneName, TimeZoneNameSchema, type ResolvedTimeZone } from './time-zone.js'

/**
 * The hours a person works: a personal-only setting
 * (docs/standards/team-calendar.md → "Working hours and time off"). Shown to
 * the person's team whatever they show of their calendar, because they wrote
 * it for the team. Everything here is a clock fact; nothing reads content.
 *
 * The stored value is a week (`WorkingWeekSchema`): wall-clock hours in the
 * person's own time zone (`clock.timeZone`, `time-zone.ts`). A reader joins
 * them into `WorkingHours`, the week in a named zone, which is also how a
 * machine's hours are kept (`workingHoursIn`).
 */

/** The person's own row in the settings cascade, at the personal level. */
export const WORKING_HOURS_SETTING_KEY = 'person.workingHours'

export const WORKING_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type WorkingDay = (typeof WORKING_DAYS)[number]

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/u)

/** One day's hours: from `start` to a later `end` the same day. */
const DayHours = z.object({ start: TimeOfDay, end: TimeOfDay }).strict()
  .refine((hours) => hours.start < hours.end, { message: 'END_NOT_AFTER_START', path: ['end'] })

/** Each weekday's hours, or null for a day not worked. */
export const WorkingWeekDaysSchema = z.object({
  mon: DayHours.nullable(), tue: DayHours.nullable(), wed: DayHours.nullable(), thu: DayHours.nullable(),
  fri: DayHours.nullable(), sat: DayHours.nullable(), sun: DayHours.nullable(),
}).strict()

const someDayWorks = (hours: { days: z.infer<typeof WorkingWeekDaysSchema> }): boolean =>
  WORKING_DAYS.some((day) => hours.days[day] !== null)

/**
 * What a person stores: each weekday's hours, or null for a day they do not
 * work, in their own time zone. At least one day works: "never" is no hours.
 *
 * `timeZone` is the zone hours carried before a person's zone was kept on its
 * own. Both shapes are read, and writers still put the zone the hours are in
 * beside them, so a reader from before `clock.timeZone` still parses every
 * row during the release that introduces it. It answers only for a person
 * with no zone of their own (`workingHoursIn`); a later release drops it.
 * Any string is kept as it is, so a zone this runtime no longer knows never
 * loses the week.
 */
export const WorkingWeekSchema = z.object({
  days: WorkingWeekDaysSchema,
  timeZone: z.string().min(1).max(100).optional(),
}).strict()
  .refine(someDayWorks, { message: 'NO_WORKING_DAY', path: ['days'] })
export type WorkingWeek = z.infer<typeof WorkingWeekSchema>

/** A week of hours in a named zone: a person's, joined with their zone, or a machine's. */
export const WorkingHoursSchema = z.object({ timeZone: TimeZoneNameSchema, days: WorkingWeekDaysSchema }).strict()
  .refine(someDayWorks, { message: 'NO_WORKING_DAY', path: ['days'] })
export type WorkingHours = z.infer<typeof WorkingHoursSchema>

/** Monday to Friday, 09:00 to 17:00: the week a person starts with. */
export const defaultWorkingWeek = (): WorkingWeek => {
  const day = { start: '09:00', end: '17:00' }
  return { days: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: null, sun: null } }
}

/** The usual working week in a named zone. */
export const defaultWorkingHours = (timeZone: string): WorkingHours => ({ timeZone, ...defaultWorkingWeek() })

/** A stored week, or null when there is none or it does not parse. */
export const parseWorkingWeek = (stored: unknown): WorkingWeek | null => {
  const parsed = WorkingWeekSchema.safeParse(stored)
  return parsed.success ? parsed.data : null
}

/**
 * A person's week in the zone it is in: their own `clock.timeZone` when they
 * keep one, else the zone the stored week still carries (when the runtime
 * knows it), else the team's or organisation's default, else UTC.
 */
export const workingHoursIn = (
  week: WorkingWeek,
  zone: Pick<ResolvedTimeZone, 'timeZone' | 'setAtScope'>,
): WorkingHours => {
  const carried = zone.setAtScope !== 'user' && week.timeZone && isTimeZoneName(week.timeZone) ? week.timeZone : null
  return { timeZone: carried ?? zone.timeZone, days: week.days }
}

/** Zoned hours, or null when there are none or they do not parse. */
export const parseWorkingHours = (stored: unknown): WorkingHours | null => {
  const parsed = WorkingHoursSchema.safeParse(stored)
  return parsed.success ? parsed.data : null
}

// ─── Clock arithmetic in a named zone ────────────────────────────────────

type ZonedDate = { year: number; month: number; day: number }

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** One formatter per calculation: a zone's wall clock, read as numbers. */
const clockOf = (timeZone: string): Intl.DateTimeFormat => new Intl.DateTimeFormat('en-US', {
  timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
})

/** The zone's wall clock at an instant, as if it were UTC, in milliseconds. */
const wallClock = (instant: number, clock: Intl.DateTimeFormat): number => {
  const parts = clock.formatToParts(new Date(instant))
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? '0')
  return Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
}

const dateAt = (instant: Date, clock: Intl.DateTimeFormat): ZonedDate => {
  const wall = new Date(wallClock(instant.getTime(), clock))
  return { year: wall.getUTCFullYear(), month: wall.getUTCMonth() + 1, day: wall.getUTCDate() }
}

const instantAt = (date: ZonedDate, minutes: number, clock: Intl.DateTimeFormat): Date => {
  const asUtc = Date.UTC(date.year, date.month - 1, date.day, 0, minutes)
  const offset = wallClock(asUtc, clock) - asUtc
  let instant = asUtc - offset
  const offsetThere = wallClock(instant, clock) - instant
  if (offsetThere !== offset) instant = asUtc - offsetThere
  return new Date(instant)
}

/** The calendar date the zone shows at an instant. */
export const zonedDateOf = (instant: Date, timeZone: string): ZonedDate => dateAt(instant, clockOf(timeZone))

/**
 * The instant at which the zone's clock reads `minutes` past midnight on
 * `date`. Across a clock change the offset is asked again at the answer, so
 * the hour that does not exist lands on the hour after it.
 */
export const zonedInstant = (date: ZonedDate, minutes: number, timeZone: string): Date =>
  instantAt(date, minutes, clockOf(timeZone))

const addZonedDays = (date: ZonedDate, days: number): ZonedDate => {
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + days))
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() }
}

const weekdayOf = (date: ZonedDate): WorkingDay =>
  WORKING_DAYS[(new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay() + 6) % 7]!

export type TimeInterval = { start: Date; end: Date }

/**
 * The stretches of `[from, to)` in which the person works, in order: each of
 * their working days' hours as instants, clipped to the range.
 */
export const workingIntervals = (hours: WorkingHours, from: Date, to: Date): TimeInterval[] => {
  const intervals: TimeInterval[] = []
  if (!(to > from)) return intervals
  // A day early and a day late: a zone far from the range's own still has its days counted.
  const clock = clockOf(hours.timeZone)
  let date = addZonedDays(dateAt(from, clock), -1)
  const last = addZonedDays(dateAt(to, clock), 1)
  const key = (value: ZonedDate) => value.year * 10_000 + value.month * 100 + value.day
  while (key(date) <= key(last)) {
    const day = hours.days[weekdayOf(date)]
    if (day) {
      const start = instantAt(date, minutesOf(day.start), clock)
      const end = instantAt(date, minutesOf(day.end), clock)
      const clippedStart = start > from ? start : from
      const clippedEnd = end < to ? end : to
      if (clippedEnd > clippedStart) intervals.push({ start: clippedStart, end: clippedEnd })
    }
    date = addZonedDays(date, 1)
  }
  return intervals
}

/** How far ahead of UTC the zone is at an instant, in minutes. */
export const zoneOffsetMinutes = (instant: Date, timeZone: string): number =>
  Math.round((wallClock(instant.getTime(), clockOf(timeZone)) - instant.getTime()) / 60_000)
