import { FinanceScheduleDateSchema } from '@nessie/schemas/finance-schedule'
import { createIntlFinanceScheduleCalendar, type FinanceScheduleCalendar } from '../finance-schedule/calendar.js'
import { requireForecast } from './protocol.js'

export interface FinanceForecastCalendar extends FinanceScheduleCalendar {
  /** Milliseconds of the local wall clock, under the same pinned tzdb as businessDateAt. */
  localClockAt(instant: string, timeZone: string): number
}
export function createIntlFinanceForecastCalendar(): FinanceForecastCalendar {
  const calendar = createIntlFinanceScheduleCalendar()
  return Object.freeze({ ...calendar, localClockAt(instant: string, timeZone: string) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23',
        hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(instant))
      const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(x => x.type === type)?.value)
      return part('hour') * 3600000 + part('minute') * 60000 + part('second') * 1000 + Number(instant.slice(20, 23))
    } catch { requireForecast(false, 'calendar_unavailable') }
  } })
}
/** Calendar-date addition preserving the endpoint's local wall clock; elapsed horizons remain UTC durations. */
export function isForecastLabelMature(calendar: FinanceForecastCalendar, zone: string,
  end: string, observation: string, lagDays: number): boolean {
  const wallTime = (instant: string) => {
    let date: string, clock: number
    try { date = calendar.businessDateAt(instant, zone); clock = calendar.localClockAt(instant, zone) }
    catch { requireForecast(false, 'calendar_unavailable') }
    requireForecast(FinanceScheduleDateSchema.safeParse(date!).success
      && Number.isInteger(clock!) && clock! >= 0 && clock! < 86400000, 'calendar_unavailable')
    return Date.parse(date! + 'T00:00:00.000Z') + clock!
  }
  return wallTime(observation) - wallTime(end) >= lagDays * 86400000
}
