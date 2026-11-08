import { activeSettingsAccount, newFinanceCategory } from './configuration-references'
import { financeField, type FinanceSession } from './finance-records'
import { scheduleSeed, validFinanceAmount, validFinanceDate, type ScheduleKind,
  type ScheduleRecord, type SettingsEditor } from './settings-model'

export const scheduleFields: Record<string, Record<string, string>> = {
  schedule_new: { input_1160: 'name', input_1161: 'amount', select_1162: 'account', select_1164: 'category',
    select_1165: 'kind', input_1166: 'day', input_1167: 'start', select_1169: 'missing', select_1170: 'timezone',
    input_4088: 'name', input_4090: 'amount', select_4091: 'account', select_4092: 'category', select_4093: 'kind',
    input_4095: 'day', input_4096: 'start', select_4097: 'missing', select_4098: 'timezone' },
  schedule_weekly: { input_2145: 'name', input_2146: 'amount', select_2147: 'account', checkbox_2136: 'monday',
    checkbox_2137: 'wednesday', input_2138: 'interval', select_2148: 'ending', input_2149: 'count', input_2150: 'end' },
  schedule_yearly: { input_2160: 'name', input_2161: 'amount', select_2162: 'account', input_2139: 'month',
    input_2140: 'day', select_2141: 'missing', select_2163: 'ending', input_2164: 'count', input_2165: 'end' },
  schedule_custom: { input_2175: 'name', input_2176: 'amount', select_2177: 'account', input_2142: 'interval',
    select_2143: 'unit', input_2144: 'start', select_2178: 'ending', input_2179: 'count', input_2180: 'end' },
}
scheduleFields.software_schedule_edit = scheduleFields.schedule_new!
scheduleFields.schedule_invalid = scheduleFields.schedule_custom!
export const scheduleEditorRoute = (kind: ScheduleKind, id?: string): string => kind === 'Monthly'
  ? id === 'software' ? 'software_schedule_edit' : 'schedule_new'
  : `schedule_${kind === 'Custom interval' ? 'custom' : kind.toLowerCase()}`
export const scheduleDetailRoute = (record: ScheduleRecord): string => record.id === 'software'
  ? record.status === 'paused' ? 'software_schedule_paused'
    : record.status === 'attention' ? 'schedule_failed' : 'software_schedule_fixed'
  : record.status === 'paused' ? 'schedule_paused' : record.kind === 'Monthly' ? 'schedule'
    : `${scheduleEditorRoute(record.kind)}_saved`
export const scheduleRouteId = (screen: string): string => screen === 'schedule_invalid' ? 'custom'
  : screen.startsWith('software_') || screen === 'schedule_failed'
  ? 'software' : screen.includes('weekly') ? 'weekly' : screen.includes('yearly') ? 'yearly'
    : screen.includes('custom') ? 'custom' : 'rent'
export const scheduleValues = (record: ScheduleRecord): Record<string, string> => ({
  account: record.accountId, category: record.categoryId, ...Object.fromEntries(Object.entries(record).filter(([, value]) => typeof value !== 'object')
    .map(([key, value]) => [key, String(value)])), monday: String(record.weekdays.includes(1)),
  wednesday: String(record.weekdays.includes(3)),
})
export const scheduleEditor = (session: FinanceSession, screen: string): SettingsEditor => {
  const settings = session.records.settings
  const id = screen === 'software_schedule_edit' ? 'software' : settings.selectedScheduleId ?? scheduleRouteId(screen)
  const kind = screen === 'schedule_weekly' ? 'Weekly' : screen === 'schedule_yearly' ? 'Yearly'
    : ['schedule_custom', 'schedule_invalid'].includes(screen) ? 'Custom interval' : 'Monthly'
  const original = settings.schedules[id] ?? scheduleSeed(id, kind)
  const record = original
  const existing = settings.scheduleEditor?.recordId === id ? settings.scheduleEditor : undefined
  const values = existing?.values ?? { ...scheduleValues(record), ...screen === 'schedule_invalid'
    ? { interval: '0', ending: 'On a date', end: '2026-11-01' } : {} }
  const merged = { ...values }
  for (const [field, key] of Object.entries(scheduleFields[screen] ?? {})) {
    merged[key] = financeField(session, screen, field, merged[key])
  }
  return { recordId: id, values: merged, error: existing?.error
    ?? (!existing && screen === 'schedule_invalid' ? 'scheduleInterval' : undefined) }
}
export const scheduleFromEditor = (editor: SettingsEditor, previous?: ScheduleRecord): ScheduleRecord => {
  const v = editor.values
  return { ...previous ?? scheduleSeed(editor.recordId), id: editor.recordId, name: v.name!.trim(), amount: v.amount!,
    accountId: v.account!, categoryId: v.category!, kind: v.kind as ScheduleKind, start: v.start!,
    day: Number(v.day), month: Number(v.month), interval: Number(v.interval), unit: v.unit!,
    weekdays: [v.monday === 'true' ? 1 : 0, v.wednesday === 'true' ? 3 : 0].filter(Boolean),
    ending: v.ending!, count: Number(v.count), end: v.end!, missing: v.missing!, timezone: v.timezone!, status: 'active' }
}
export type ScheduleValidation = { key: string; fields: (keyof ScheduleRecord)[] }
/** The existing rules also identify the rejected controls; readers must not recreate these rules. */
export const scheduleValidation = (record: ScheduleRecord, session: FinanceSession): ScheduleValidation | undefined => {
  const required: (keyof ScheduleRecord)[] = []
  if (!record.name) required.push('name')
  const account = activeSettingsAccount(session, record.accountId)
  if (account && !validFinanceAmount(record.amount, account.currency)) required.push('amount')
  if (!validFinanceDate(record.start)) required.push('start')
  if (!account) required.push('accountId')
  if (!newFinanceCategory(session, record.categoryId, 'Expense')) required.push('categoryId')
  if (required.length) return { key: 'settingsSchedule', fields: required }
  const interval: (keyof ScheduleRecord)[] = []
  if (!Number.isInteger(record.interval) || record.interval < 1 || record.interval > 1000) interval.push('interval')
  if (record.kind === 'Weekly' && !record.weekdays.length) interval.push('weekdays')
  if (interval.length) return { key: 'scheduleInterval', fields: interval }
  const date: (keyof ScheduleRecord)[] = []
  if (!Number.isInteger(record.day) || record.day < 1 || record.day > 31) date.push('day')
  if (!Number.isInteger(record.month) || record.month < 1 || record.month > 12) date.push('month')
  if (date.length) return { key: 'settingsSchedule', fields: date }
  if (record.kind === 'Yearly' && record.day > new Date(Date.UTC(2028, record.month, 0)).getUTCDate()) {
    return { key: 'settingsSchedule', fields: ['day'] }
  }
  if (record.ending === 'After a number of entries' && (!Number.isInteger(record.count) || record.count < 1)) {
    return { key: 'settingsSchedule', fields: ['count'] }
  }
  if (record.ending === 'On a date' && (!validFinanceDate(record.end) || record.end < record.start)) {
    return { key: 'scheduleEnd', fields: ['end'] }
  }
  if (!previewSchedule(record).length) return { key: 'settingsSchedule', fields: ['start', 'ending', 'end'] }
  return undefined
}
export const validateSchedule = (record: ScheduleRecord, session: FinanceSession): string | undefined =>
  scheduleValidation(record, session)?.key

/** Bounded local calendar preview; it never executes a clock or posts money. */
export const previewSchedule = (record: ScheduleRecord, limit = 3): string[] => {
  if (!validFinanceDate(record.start) || !Number.isInteger(record.interval) || record.interval < 1) return []
  const start = new Date(`${record.start}T00:00:00Z`), dates: string[] = []
  const maximum = record.ending === 'After a number of entries' ? Math.min(record.count, limit) : limit
  for (let offset = 0; offset <= 36600 && dates.length < maximum; offset++) {
    const date = new Date(start.getTime() + offset * 86400000), iso = date.toISOString().slice(0, 10)
    if (record.ending === 'On a date' && iso > record.end) break
    const day = date.getUTCDate(), month = date.getUTCMonth() + 1
    const last = new Date(Date.UTC(date.getUTCFullYear(), month, 0)).getUTCDate()
    const monthOffset = (date.getUTCFullYear() - start.getUTCFullYear()) * 12 + month - start.getUTCMonth() - 1
    const matchDay = day === record.day || record.day > last && day === last
      && !['Skip that month', 'Skip non-leap years'].includes(record.missing)
    const matches = record.kind === 'Monthly' ? matchDay
      : record.kind === 'Yearly' ? month === record.month && matchDay
        : record.kind === 'Weekly' ? Math.floor((offset + (start.getUTCDay() + 6) % 7) / 7) % record.interval === 0
          && record.weekdays.includes(date.getUTCDay())
          : record.unit === 'Months' ? monthOffset % record.interval === 0
            && day === Math.min(start.getUTCDate(), last)
            : offset % (record.interval * (record.unit === 'Weeks' ? 7 : 1)) === 0
    if (matches) dates.push(iso)
  }
  return dates
}
