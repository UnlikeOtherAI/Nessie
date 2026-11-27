import { FinanceScheduleDateSchema, type FinanceScheduleInput } from '@nessie/schemas/finance-schedule'
import { FinanceScheduleError, requireSchedule } from './validation.js'

/** Trusted dependency, backed by the exact pinned tzdb; never supplied by an untrusted request. */
export interface FinanceScheduleCalendar {
  readonly tzdbVersion: string
  businessDateAt(instant: string, timeZone: string): string
}
/** Node's installed ICU/tzdb is usable only when it equals the requested version. No fallback. */
export function createIntlFinanceScheduleCalendar(): FinanceScheduleCalendar {
  const tzdbVersion = process.versions.tz
  if (!tzdbVersion) throw new FinanceScheduleError('calendar_unavailable')
  return Object.freeze({ tzdbVersion, businessDateAt(instant: string, timeZone: string) {
    try {
      const formatter = new Intl.DateTimeFormat('en-GB', {
        timeZone, calendar: 'gregory', numberingSystem: 'latn', era: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
      })
      const parts = formatter.formatToParts(new Date(instant))
      const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? ''
      const date = part('year').padStart(4, '0') + '-' + part('month') + '-' + part('day')
      requireSchedule(part('era') === 'AD' && FinanceScheduleDateSchema.safeParse(date).success, 'calendar_unavailable')
      return date
    } catch { throw new FinanceScheduleError('calendar_unavailable') }
  } })
}
export function scheduleBusinessDate(input: FinanceScheduleInput, calendar: FinanceScheduleCalendar): string {
  requireSchedule(calendar.tzdbVersion === input.calendar.tzdbVersion, 'tzdb_version_unavailable')
  let value: string
  try { value = calendar.businessDateAt(input.scheduleAsOfInstant, input.calendar.timeZone) }
  catch { throw new FinanceScheduleError('calendar_unavailable') }
  requireSchedule(FinanceScheduleDateSchema.safeParse(value).success, 'calendar_unavailable')
  const ids = new Set<string>()
  for (const [index, bucket] of input.buckets.entries()) {
    requireSchedule(!ids.has(bucket.id) && bucket.start < bucket.end
      && bucket.start === (input.buckets[index - 1]?.end ?? value), 'invalid_buckets')
    ids.add(bucket.id)
  }
  return value
}
