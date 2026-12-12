import { z } from 'zod'
import { ClientCalendarDateSchema as date, ClientTimeZoneSchema } from './clients-opening-hours.js'

export const FinanceCashScheduleUnitSchema = z.enum(['day', 'week', 'month', 'year'])
export const FinanceCashShortMonthSchema = z.enum(['lastDay', 'skip'])
export const FinanceCashRecurrenceFields = {
  unit: FinanceCashScheduleUnitSchema,
  interval: z.number().int().min(1).max(365),
  endsOn: date.nullable(),
  count: z.number().int().min(1).max(10000).nullable(),
  shortMonth: FinanceCashShortMonthSchema.optional(),
  timeZone: ClientTimeZoneSchema.optional(),
}
export const FinanceCashSchedulePreviewSchema = z.object({ date, ...FinanceCashRecurrenceFields }).strict()
export const FinanceCashScheduleStateSchema = z.enum(['active', 'paused', 'completed', 'cancelled', 'ended'])
export const FinanceCashScheduleDetailsSchema = z.object({
  state: FinanceCashScheduleStateSchema,
  revision: z.number().int().nonnegative(),
  startsOn: date,
  endsOn: date.nullable(),
  remaining: z.number().int().nonnegative().nullable(),
  shortMonth: FinanceCashShortMonthSchema,
  timeZone: ClientTimeZoneSchema,
  today: date,
  nextDates: z.array(date).max(3),
}).strict()
export const FINANCE_CASH_MAX_RESUME_SKIPS = 1000

export const cashDate = (value: string) => new Date(value + 'T00:00:00.000Z')
export const dayString = (value: Date) => value.toISOString().slice(0, 10)

export function cashBusinessDate(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en', {
    year: 'numeric', month: '2-digit', day: '2-digit', calendar: 'gregory', numberingSystem: 'latn', timeZone,
  }).formatToParts(instant)
  const get = (type: string) => parts.find(part => part.type === type)!.value
  return get('year').padStart(4, '0') + '-' + get('month') + '-' + get('day')
}

/** Continue on the original day after a shorter month, optionally skipping that month. */
export function nextCashDate(current: Date, startsOn: Date, unit: string, interval: number, shortMonth = 'lastDay'): Date {
  const next = new Date(current)
  if (unit === 'day' || unit === 'week') {
    next.setUTCDate(next.getUTCDate() + interval * (unit === 'week' ? 7 : 1))
    return next
  }
  const anchor = startsOn.getUTCDate()
  const months = interval * (unit === 'year' ? 12 : 1)
  next.setUTCDate(1)
  do {
    next.setUTCMonth(next.getUTCMonth() + months)
    const lastDay = new Date(next)
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0)
    if (anchor <= lastDay.getUTCDate() || shortMonth === 'lastDay') {
      next.setUTCDate(Math.min(anchor, lastDay.getUTCDate()))
      break
    }
  } while (next.getUTCFullYear() <= 9999)
  return next
}

export type FinanceCashRecurrence = {
  startsOn: Date
  endsOn: Date | null
  unit: string
  interval: number
  shortMonth: string
}

export function advanceCashSchedule(rule: FinanceCashRecurrence, current: Date, remaining: number | null) {
  const left = remaining === null ? null : remaining - 1
  const next = nextCashDate(current, rule.startsOn, rule.unit, rule.interval, rule.shortMonth)
  return { remaining: left, nextOn: left === 0 || next.getUTCFullYear() > 9999
    || (rule.endsOn && next > rule.endsOn) ? null : next }
}

export function previewCashSchedule(rule: FinanceCashRecurrence, first: Date | null, remaining: number | null) {
  const dates: string[] = []
  let next = first
  for (let i = 0; i < 3 && next && remaining !== 0; i++) {
    dates.push(dayString(next))
    const upcoming = advanceCashSchedule(rule, next, remaining)
    next = upcoming.nextOn
    remaining = upcoming.remaining
  }
  return dates
}
