import { z } from 'zod'

export const CLIENT_WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export const CLIENT_DAY_MINUTES = 1440
export const CLIENT_MAX_DAY_INTERVALS = 8
export const CLIENT_MAX_HOURS_EXCEPTIONS = 366

export const ClientCalendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 1
    && date.toISOString().slice(0, 10) === value
}, 'INVALID_CALENDAR_DATE')
export const ClientTimeZoneSchema = z.string().min(1).max(100).refine((value) => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true }
  catch { return false }
}, 'INVALID_TIME_ZONE')

const Interval = z.object({
  start: z.number().int().min(0).max(1439), end: z.number().int().min(0).max(1440),
  endDayOffset: z.union([z.literal(0), z.literal(1)]),
}).strict().refine((value) => {
  const duration = value.end + value.endDayOffset * CLIENT_DAY_MINUTES - value.start
  return duration > 0 && duration <= CLIENT_DAY_MINUTES
}, 'INVALID_HOURS_INTERVAL')
export type ClientHoursInterval = z.infer<typeof Interval>
export const ClientHoursDaySchema = z.object({
  state: z.enum(['unknown', 'closed', 'all_day', 'intervals']),
  intervals: z.array(Interval).max(CLIENT_MAX_DAY_INTERVALS),
}).strict().superRefine((value, ctx) => {
  if ((value.state === 'intervals') !== (value.intervals.length > 0)) {
    ctx.addIssue({ code: 'custom', message: 'CONTRADICTORY_HOURS_STATE', path: ['intervals'] })
  }
})
export type ClientHoursDay = z.infer<typeof ClientHoursDaySchema>
export const ClientHoursWeekSchema = z.object({
  mon: ClientHoursDaySchema, tue: ClientHoursDaySchema, wed: ClientHoursDaySchema,
  thu: ClientHoursDaySchema, fri: ClientHoursDaySchema, sat: ClientHoursDaySchema, sun: ClientHoursDaySchema,
}).strict()
const Hours = z.object({
  timeZone: ClientTimeZoneSchema, weekly: ClientHoursWeekSchema,
  exceptions: z.array(z.object({ date: ClientCalendarDateSchema, hours: ClientHoursDaySchema }).strict())
    .max(CLIENT_MAX_HOURS_EXCEPTIONS),
}).strict()
export type ClientOpeningHours = z.infer<typeof Hours>

type Range = { start: number; end: number }
const ranges = (day: ClientHoursDay): Range[] => day.state === 'all_day'
  ? [{ start: 0, end: CLIENT_DAY_MINUTES }]
  : day.intervals.map((interval) => ({ start: interval.start,
    end: interval.end + interval.endDayOffset * CLIENT_DAY_MINUTES }))
const overlaps = (values: Range[]): boolean => {
  const sorted = [...values].sort((a, b) => a.start - b.start || a.end - b.end)
  return sorted.some((value, index) => index > 0 && value.start < sorted[index - 1]!.end)
}
const adjacentDate = (value: string, offset: number): string => {
  const date = new Date(`${value}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}
const weekday = (value: string): typeof CLIENT_WEEKDAYS[number] =>
  CLIENT_WEEKDAYS[(new Date(`${value}T00:00:00.000Z`).getUTCDay() + 6) % 7]!

/** Local dates only. An exception replaces the complete day, including an incoming overnight tail. */
export const clientHoursForDate = (hours: ClientOpeningHours, date: string): {
  state: ClientHoursDay['state']; intervals: Range[]; exceptional: boolean
} => {
  ClientCalendarDateSchema.parse(date)
  const exception = hours.exceptions.find((entry) => entry.date === date)
  const day = exception?.hours ?? hours.weekly[weekday(date)]
  const own = ranges(day).map((range) => ({ ...range, end: Math.min(range.end, CLIENT_DAY_MINUTES) }))
  if (exception) return { state: day.state, intervals: own, exceptional: true }
  const previousDate = adjacentDate(date, -1)
  const previous = hours.exceptions.find((entry) => entry.date === previousDate)?.hours
    ?? hours.weekly[weekday(previousDate)]
  const incoming = ranges(previous).filter((range) => range.end > CLIENT_DAY_MINUTES)
    .map((range) => ({ start: 0, end: range.end - CLIENT_DAY_MINUTES }))
  return { state: day.state, intervals: [...incoming, ...own].sort((a, b) => a.start - b.start), exceptional: false }
}

export const ClientOpeningHoursSchema = Hours.superRefine((hours, ctx) => {
  const weekLength = CLIENT_WEEKDAYS.length * CLIENT_DAY_MINUTES
  const week = CLIENT_WEEKDAYS.flatMap((day, index) => ranges(hours.weekly[day]).map((range) => ({
    start: range.start + index * CLIENT_DAY_MINUTES, end: range.end + index * CLIENT_DAY_MINUTES,
  })))
  // Duplicate the first week's ranges at the next boundary to include Sunday-to-Monday overlaps.
  if (overlaps([...week, ...week.map((range) => ({ start: range.start + weekLength, end: range.end + weekLength }))])) {
    ctx.addIssue({ code: 'custom', message: 'OVERLAPPING_HOURS', path: ['weekly'] })
  }
  const dates = new Set<string>()
  for (const [index, exception] of hours.exceptions.entries()) {
    if (!ClientCalendarDateSchema.safeParse(exception.date).success) continue
    if (dates.has(exception.date)) {
      ctx.addIssue({ code: 'custom', message: 'DUPLICATE_HOURS_EXCEPTION', path: ['exceptions', index, 'date'] })
    }
    dates.add(exception.date)
    // The next date may inherit this exception's overnight tail. Another exception overrides it.
    for (const date of [exception.date, adjacentDate(exception.date, 1)]) {
      if (!ClientCalendarDateSchema.safeParse(date).success) continue
      if (overlaps(clientHoursForDate(hours, date).intervals)) {
        ctx.addIssue({ code: 'custom', message: 'OVERLAPPING_HOURS', path: ['exceptions', index, 'hours'] })
      }
    }
  }
})

export const emptyClientOpeningHours = (timeZone: string): ClientOpeningHours => ({
  timeZone, weekly: { mon: { state: 'unknown', intervals: [] }, tue: { state: 'unknown', intervals: [] },
    wed: { state: 'unknown', intervals: [] }, thu: { state: 'unknown', intervals: [] },
    fri: { state: 'unknown', intervals: [] }, sat: { state: 'unknown', intervals: [] },
    sun: { state: 'unknown', intervals: [] } }, exceptions: [],
})
