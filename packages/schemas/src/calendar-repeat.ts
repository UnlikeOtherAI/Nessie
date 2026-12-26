import { z } from 'zod'

import { WORKING_DAYS } from './working-hours.js'

/**
 * How an event of a calendar kept in Nessie repeats
 * (docs/standards/nessie-calendars.md → "Repeating"). Every occurrence is an
 * event of its own, made when the repeat is saved, so moving one, answering
 * one or taking one off never needs an exception list. That is why a repeat
 * always says when it ends.
 */

/** The longest a repeat runs from its first day: a year. */
export const CALENDAR_REPEAT_MAX_DAYS = 366
/** The most events one repeat makes. A daily one for a year fits. */
export const CALENDAR_REPEAT_MAX_EVENTS = 370

const DateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'INVALID_DATE')
const until = DateOnly

/**
 * `rota` is days on and days off in turn, starting with a day on: four on,
 * four off. `until` is the last day an occurrence may start on.
 */
export const CalendarRepeatSchema = z.discriminatedUnion('every', [
  z.object({ every: z.literal('day'), interval: z.number().int().min(1).max(30), until }).strict(),
  z.object({
    every: z.literal('week'), interval: z.number().int().min(1).max(12),
    days: z.array(z.enum(WORKING_DAYS)).min(1).max(7), until,
  }).strict(),
  z.object({ every: z.literal('month'), interval: z.number().int().min(1).max(12), until }).strict(),
  z.object({
    every: z.literal('rota'), on: z.number().int().min(1).max(31), off: z.number().int().min(1).max(31), until,
  }).strict(),
])
export type CalendarRepeat = z.infer<typeof CalendarRepeatSchema>

const DAY_MS = 24 * 60 * 60 * 1000
const dayNumber = (date: string): number => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS)
const dateOf = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10)
/** Monday is 0. The epoch was a Thursday. */
const weekday = (day: number): number => (((day + 3) % 7) + 7) % 7

/** The same day `months` later, or the last day of a month too short to have it. */
const monthsLater = (date: string, months: number): number => {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate()
  return Math.round(Date.UTC(year, month - 1 + months, Math.min(day, last)) / DAY_MS)
}

/**
 * The days a repeat falls on, first one included whatever the rule says of
 * it: the event being repeated is always there. Calendar days, not instants,
 * so an hour lost to a clock change never moves an occurrence to another day.
 */
export const repeatDates = (rule: CalendarRepeat, first: string): string[] => {
  const start = dayNumber(first)
  const end = Math.min(dayNumber(rule.until), start + CALENDAR_REPEAT_MAX_DAYS)
  const days = new Set<number>([start])
  if (rule.every === 'month') {
    for (let step = rule.interval; ; step += rule.interval) {
      const day = monthsLater(first, step)
      if (day > end) break
      days.add(day)
    }
  } else {
    const monday = start - weekday(start)
    for (let day = start + 1; day <= end; day += 1) {
      const falls = rule.every === 'day' ? (day - start) % rule.interval === 0
        : rule.every === 'rota' ? (day - start) % (rule.on + rule.off) < rule.on
          : Math.floor((day - monday) / 7) % rule.interval === 0
            && rule.days.includes(WORKING_DAYS[weekday(day)]!)
      if (falls) days.add(day)
    }
  }
  return [...days].sort((left, right) => left - right).slice(0, CALENDAR_REPEAT_MAX_EVENTS).map(dateOf)
}
