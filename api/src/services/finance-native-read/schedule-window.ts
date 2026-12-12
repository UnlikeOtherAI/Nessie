import type { AuthorizedActionContext } from '@nessie/schemas'
import { createIntlFinanceScheduleCalendar } from '../finance-schedule/index.js'
import type { createFinanceNativeReadService, FinanceNativeReadSchedule } from './index.js'

/** The Finance screen's receivables schedule: four UTC weeks from one recorded instant. */
export const readFinanceReceivablesWindow = async (
  readers: ReturnType<typeof createFinanceNativeReadService>, actor: AuthorizedActionContext,
  query: Pick<FinanceNativeReadSchedule, 'snapshot' | 'filter'>, start: string,
) => {
  const calendar = createIntlFinanceScheduleCalendar()
  const first = new Date(start)
  first.setUTCHours(0, 0, 0, 0)
  const date = (offset: number) => new Date(first.valueOf() + offset * 86400000).toISOString().slice(0, 10)
  const read = await readers.getSchedule(actor, { ...query, scheduleAsOfInstant: start,
    calendar: { timeZone: 'UTC', tzdbVersion: calendar.tzdbVersion, ruleVersion: 'iso8601-calendar-v1' },
    buckets: Array.from({ length: 4 }, (_, index) => ({
      id: 'week-' + (index + 1), start: date(index * 7), end: date((index + 1) * 7),
    })) }, calendar)
  return { output: read.output, coverage: read.coverage, disputePrefix: read.disputePrefix }
}
