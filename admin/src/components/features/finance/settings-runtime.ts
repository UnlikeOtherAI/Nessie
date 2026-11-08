import { analysisFieldChange, analysisFieldValues } from './analysis-model'
import type { FinanceSession } from './finance-records'
import { categoryFieldChange, categoryFieldValues } from './category-record'
import { preferenceFieldChange, preferenceFieldValues } from './preferences-record'
import { rateFieldChange, rateFieldValues } from './rate-record'
import { missedEntryFieldValues, scheduleFieldChange, scheduleFieldDestination } from './schedule-record'
import { scheduleEditor, scheduleFields } from './schedule-model'
import { templateFieldChange, templateFieldDestination, templateFieldValues } from './template-record'
import { homeFieldChange, homeFieldValues } from './home-model'
import { retailFieldChange, retailFieldValues } from './retail-record'
import { recoveryFieldChange, recoveryFieldValues } from './home-recovery'

export const settingsFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined =>
  homeFieldChange(session, screen, id, value) ?? retailFieldChange(session, screen, id, value)
    ?? recoveryFieldChange(session, screen, id, value)
    ?? analysisFieldChange(session, screen, id, value) ?? scheduleFieldChange(session, screen, id, value)
    ?? categoryFieldChange(session, screen, id, value)
    ?? templateFieldChange(session, screen, id, value) ?? rateFieldChange(session, screen, id, value)
    ?? preferenceFieldChange(session, screen, id, value)

export const settingsFieldValues = (session: FinanceSession, screen: string): Record<string, string> => ({
  ...homeFieldValues(session, screen), ...retailFieldValues(session, screen), ...recoveryFieldValues(session, screen),
  ...analysisFieldValues(session, screen), ...categoryFieldValues(session, screen),
  ...templateFieldValues(session, screen), ...rateFieldValues(session, screen),
  ...preferenceFieldValues(session, screen),
  ...screen === 'software_missed_entry' ? missedEntryFieldValues(session) : {},
  ...scheduleFields[screen] ? Object.fromEntries(Object.entries(scheduleFields[screen]!)
    .map(([id, key]) => [id, scheduleEditor(session, screen).values[key]!])) : {},
})
export const settingsFieldDestination = (screen: string, id: string, value: string): string | undefined =>
  scheduleFieldDestination(screen, id, value) ?? templateFieldDestination(screen, id, value)

export const settingsError = (session: FinanceSession, screen: string): string | undefined => {
  if (session.records.home.retail.error?.screen === screen) return session.records.home.retail.error.key
  const settings = session.records.settings
  if (scheduleFields[screen]) return scheduleEditor(session, screen).error
  if (screen === 'software_missed_entry') return settings.occurrenceEditor?.error
  if (screen.startsWith('category_')) return settings.categoryEditor?.error
  if (screen.startsWith('template_')) return settings.templateEditor?.error
  if (screen === 'reporting_preferences' || screen === 'review_defaults') return settings.preferenceEditor?.error
  if (screen === 'exchange_rate_edit') return settings.rateEditor?.error
  if (screen === 'reports') return settings.reportError
  if (screen === 'analysis_new') return session.records.reports.analysisError
  if (screen === 'tags') return settings.tagError
  return undefined
}
