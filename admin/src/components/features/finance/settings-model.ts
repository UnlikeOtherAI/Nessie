import type { FinanceCategory, FinanceRate, FinanceSession } from './finance-records'

export type ScheduleKind = 'Monthly' | 'Weekly' | 'Yearly' | 'Custom interval'
export type ScheduleRecord = {
  id: string; name: string; amount: string; accountId: string; categoryId: string; kind: ScheduleKind
  start: string; day: number; month: number; interval: number; unit: string; weekdays: number[]
  ending: string; count: number; end: string; missing: string; timezone: string
  status: 'active' | 'paused' | 'attention'
  missedDate?: string
  occurrences: Record<string, { disposition: 'skipped' | 'recorded'; movementId?: string; movementIds?: string[]; transferId?: string }>
}
export type TemplateRecord = {
  id: string; name: string; kind: 'Expense' | 'Income' | 'Transfer'; payee: string
  accountId: string; destinationId: string; categoryId: string; amount: string
}
export type SettingsEditor = { recordId: string; values: Record<string, string>; error?: string }
export type ReportScope = {
  from: string; to: string; currency: string; timezone: string; yearStart: string; yearStartDay?: number
}
export type FinancePreferences = {
  currency: string; timezone: string; yearStart: string; yearStartDay: number
  requireCategory: boolean; checkTotals: boolean; taxTreatment: string
}
export type FinanceSettings = {
  schedules: Record<string, ScheduleRecord>; templates: Record<string, TemplateRecord>
  preferences: FinancePreferences; tags: { id: string; name: string }[]; savedTagId?: string
  scheduleEditor?: SettingsEditor; templateEditor?: SettingsEditor; categoryEditor?: SettingsEditor
  rateEditor?: SettingsEditor; preferenceEditor?: SettingsEditor
  selectedRate?: Pick<FinanceRate, 'from' | 'to' | 'date'>
  occurrenceEditor?: SettingsEditor
  selectedScheduleId?: string; selectedTemplateId?: string; selectedCategoryId?: string
  templateOrigin?: { screen: string; scheduleId?: string }; generatedScheduleId?: string
  reportScope?: ReportScope; reportError?: string; tagError?: string; rateReturn?: string
  mailboxConnection: 'expired' | 'awaiting-check' | 'checked'
}

export const scheduleSeed = (id: string, kind: ScheduleKind = 'Monthly'): ScheduleRecord => ({
  id, name: id === 'rent' ? 'Studio rent' : id === 'software' ? 'Software subscription' : `${kind} entry`,
  amount: id === 'rent' ? '800.00' : id === 'software' ? '29.00' : '50.00',
  accountId: id === 'software' ? 'old-eur' : 'main',
  categoryId: id === 'rent' ? 'rent' : 'software', kind, start: kind === 'Monthly' ? '2026-12-01' : '2026-11-09',
  day: kind === 'Yearly' ? 28 : 1, month: 2, interval: kind === 'Custom interval' ? 14 : 1,
  unit: 'Days', weekdays: [1, 3], ending: 'Never', count: 12, end: '2027-12-31',
  missing: 'Use the last day of the month', timezone: 'Europe/London',
  status: id === 'software' ? 'attention' : 'active', occurrences: {},
  ...['rent', 'software'].includes(id) ? { missedDate: '2026-11-01' } : {},
})
export const initialFinanceSettings = (): FinanceSettings => ({
  schedules: Object.fromEntries([scheduleSeed('rent'), scheduleSeed('software'), scheduleSeed('weekly', 'Weekly')]
    .map(record => [record.id, record.id === 'rent' ? { ...record, missedDate: undefined,
      occurrences: { '2026-11-01': { disposition: 'recorded', movementId: 'rent', movementIds: ['rent'] } } } : record])),
  templates: {
    supplies: { id: 'supplies', name: 'Studio supplies', kind: 'Expense', payee: 'OfficeLab',
      accountId: 'main', destinationId: '', categoryId: 'office', amount: '' },
    consulting: { id: 'consulting', name: 'Consulting payment', kind: 'Income', payee: 'Harbour Studio',
      accountId: 'main', destinationId: '', categoryId: 'income', amount: '' },
    topup: { id: 'topup', name: 'Top up Euro account', kind: 'Transfer', payee: '',
      accountId: 'main', destinationId: 'eur', categoryId: '', amount: '' },
  },
  preferences: { currency: 'GBP', timezone: 'Europe/London', yearStart: 'January', yearStartDay: 1, requireCategory: true,
    checkTotals: true, taxTreatment: 'No default — review each receipt' },
  tags: [{ id: 'studio', name: 'Studio' }, { id: 'november', name: 'November' }],
  mailboxConnection: 'expired',
})
export const initialFinanceCategories = (): FinanceCategory[] => [
  ['office', 'Office supplies', 'Expense'], ['travel', 'Travel', 'Expense'], ['income', 'Client income', 'Income'],
  ['meals', 'Meals', 'Expense'], ['rent', 'Rent', 'Expense'], ['utilities', 'Utilities', 'Expense'],
  ['software', 'Software', 'Expense'], ['other-expenses', 'Other expenses', 'Expense'], ['other-income',
    'Other income', 'Income'],
].map(([id, name, kind]) => ({ id: id!, name: name!, kind: kind!, parent: kind === 'Income' ? 'Income' : 'Expenses',
  archived: false }))

export const selectFinanceSchedules = (session: FinanceSession): ScheduleRecord[] =>
  Object.values(session.records.settings.schedules)
export const selectFinanceTemplates = (session: FinanceSession): TemplateRecord[] =>
  Object.values(session.records.settings.templates)
export const selectFinanceCategories = (session: FinanceSession, includeArchived = false): FinanceCategory[] =>
  session.records.categories.filter(record => includeArchived || !record.archived)
export const resolveFinanceCategoryForNewUse = (session: FinanceSession, id: string): FinanceCategory | undefined => {
  const seen = new Set<string>()
  let record = session.records.categories.find(item => item.id === id)
  while (record?.archived && record.replacementId && !seen.has(record.id)) {
    seen.add(record.id)
    record = session.records.categories.find(item => item.id === record!.replacementId)
  }
  return record?.archived ? undefined : record
}
export const selectFinancePreferences = (session: FinanceSession): FinancePreferences =>
  session.records.settings.preferences
export const selectFinanceMailboxConnection = (session: FinanceSession): FinanceSettings['mailboxConnection'] =>
  session.records.settings.mailboxConnection
export const selectFinanceTags = (session: FinanceSession): string[] => [...new Set([
  ...session.records.settings.tags.map(tag => tag.name), String(session.state.travel_tag ?? 'Business travel'),
])]
export const selectFinanceReportScope = (session: FinanceSession): ReportScope =>
  session.records.settings.reportScope ?? {
  from: '2026-11-01', to: '2026-11-30', ...selectFinancePreferences(session),
}
export const withFinanceSettings = (session: FinanceSession, change: Partial<FinanceSettings>): FinanceSession => ({
  ...session, records: { ...session.records, settings: { ...session.records.settings, ...change } },
})
export const validFinanceDate = (date: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(date)
  && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
export const accountCurrency = (account: string): string => account.split(' · ')[1] ?? 'GBP'
export const validFinanceAmount = (amount: string, currency = 'GBP'): boolean => {
  const digits = currency === 'JPY' ? 0 : currency === 'KWD' ? 3 : 2
  return new RegExp(`^\\d+(?:\\.\\d{1,${Math.max(1, digits)}})?$`).test(amount)
    && (digits !== 0 || !amount.includes('.')) && Number(amount) > 0 && Number.isFinite(Number(amount))
    && Number(amount) <= Number.MAX_SAFE_INTEGER / 1000
}
export const nextSettingsId = (prefix: string, ids: string[]): string => {
  let index = 1
  while (ids.includes(`${prefix}-${index}`)) index++
  return `${prefix}-${index}`
}
