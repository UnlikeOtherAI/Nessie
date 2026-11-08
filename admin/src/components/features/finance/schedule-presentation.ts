import { financeMoney, type FinanceSession } from './finance-records'
import type { MockNode } from './mock-types'
import type { ScheduleRecord } from './settings-model'
import { previewSchedule } from './schedule-model'
import { financeAccount } from './ledger-model'
import { settingsAccountLabel } from './configuration-references'

/** Detail readback uses the committed record, including the rule behind its preview. */
export const scheduleFacts = (record: ScheduleRecord, session: FinanceSession): MockNode => {
  const prefix = 'schedulePresentation.'
  const row = (key: string, value: string, valueKey?: string, valueValues?: Record<string, string | number>) =>
    ({ labelKey: `${prefix}${key}`, c1: value, ...valueKey ? { valueKey: `${prefix}${valueKey}`, valueValues } : {} })
  const rule = record.kind === 'Monthly' ? 'monthly' : record.kind === 'Yearly' ? 'yearly'
    : record.kind === 'Weekly' ? 'weekly' : record.unit === 'Weeks' ? 'weekly'
      : record.unit === 'Months' ? 'customMonths' : 'customDays'
  const rows = [
    row('amount', financeMoney(record.amount, financeAccount(session, record.accountId)?.currency ?? 'GBP')),
    row('account', settingsAccountLabel(session, record.accountId)),
    row('category', session.records.categories.find(item => item.id === record.categoryId)?.name ?? '—'),
    row('repeats', '', rule, { day: record.day, month: record.month, interval: record.interval, unit: record.unit }),
    ...record.kind === 'Weekly' ? [row('weekdays', '', record.weekdays.length === 2 ? 'mondayWednesday'
      : record.weekdays[0] === 1 ? 'monday' : 'wednesday')] : [],
    row('starts', record.start),
    row('ends', record.ending === 'On a date' ? record.end : '', record.ending === 'On a date' ? undefined
      : record.ending === 'Never' ? 'never' : 'afterCount', { count: record.count }),
    ...['Monthly', 'Yearly'].includes(record.kind) ? [row('missingDay', record.missing)] : [],
    row('timezone', record.timezone),
    ...previewSchedule(record).map((date, index) => row(index ? 'followingEntry' : 'nextEntry', date)),
  ]
  return { id: `finance-schedule-facts-${record.id}`, component: 'table',
    presentation: { kind: 'facts', label: 'c0', value: 'c1', numericRows: [0] },
    props: { columns: [{ key: 'c0', label: 'Setting' }, { key: 'c1', label: 'Value' }], rows } }
}
