import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UserPreferences } from '@nessie/schemas'
import { useIsOrganizationAdmin, type useUpdatePreferences } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { usePatchQueue } from '../../../hooks/usePatchQueue'
import type { SettingsFeedback } from '../../shared/settings-feedback'

const DEFAULT_QUIET_START = '22:00'
const DEFAULT_QUIET_END = '07:00'

const FALLBACK_TIME_ZONES = [
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Australia/Sydney',
  'UTC',
]

type SupportedValuesIntl = typeof Intl & {
  supportedValuesOf?: (key: 'timeZone') => string[]
}

const getSupportedTimeZones = (): string[] => {
  const supportedValuesOf = (Intl as SupportedValuesIntl).supportedValuesOf
  return supportedValuesOf ? supportedValuesOf('timeZone') : FALLBACK_TIME_ZONES
}

const getTimeZoneOptions = (selectedTimeZone: string, browserTimeZone: string): string[] => {
  const values = [selectedTimeZone, browserTimeZone, ...getSupportedTimeZones()]
  return [...new Set(values.filter((value) => value.length > 0))].sort((a, b) =>
    a.localeCompare(b),
  )
}

type PreferenceValues = {
  pushAssignedWork: boolean
  pushBudgetAlerts: boolean
  pushClientsAttention: boolean
  pushCodingSessions: boolean
  pushEnabled: boolean
  pushLiveProgress: boolean
  pushMentions: boolean
  pushMessages: boolean
  pushPublishedKnowledge: boolean
  pushShowMessagePreviews: boolean
  pushTriggerHealth: boolean
  quietEnd: string
  quietHoursEnabled: boolean
  quietStart: string
  quietTimezone: string
}

const QUIET_FIELDS = ['quietEnd', 'quietHoursEnabled', 'quietStart', 'quietTimezone'] as const

const valuesOf = (preferences: UserPreferences, browserTimeZone: string): PreferenceValues => ({
  pushAssignedWork: preferences.pushAssignedWork ?? true,
  pushBudgetAlerts: preferences.pushBudgetAlerts ?? true,
  pushClientsAttention: preferences.pushClientsAttention ?? true,
  pushCodingSessions: preferences.pushCodingSessions ?? true,
  pushEnabled: preferences.pushEnabled ?? true,
  pushLiveProgress: preferences.pushLiveProgress ?? true,
  pushMentions: preferences.pushMentions ?? true,
  pushMessages: preferences.pushMessages ?? true,
  pushPublishedKnowledge: preferences.pushPublishedKnowledge ?? true,
  pushShowMessagePreviews: preferences.pushShowMessagePreviews ?? true,
  pushTriggerHealth: preferences.pushTriggerHealth ?? true,
  quietEnd: preferences.pushQuietHours?.end ?? DEFAULT_QUIET_END,
  quietHoursEnabled: Boolean(preferences.pushQuietHours),
  quietStart: preferences.pushQuietHours?.start ?? DEFAULT_QUIET_START,
  quietTimezone: preferences.pushQuietHours?.timezone ?? browserTimeZone,
})

// The preferences PATCH merges per key, so a change sends only the keys it
// touched: a switch its own, any quiet-hours field the whole `pushQuietHours`
// (`null` clears it). Sibling keys (theme, fontScale, starred) are untouched.
// Null while a quiet-hours time is still being typed: nothing to send yet.
export const preferencesPatch = (
  values: PreferenceValues,
  changed: readonly (keyof PreferenceValues)[],
): UserPreferences | null => {
  const patch: UserPreferences = {}
  for (const key of changed) {
    if ((QUIET_FIELDS as readonly string[]).includes(key)) continue
    patch[key as Exclude<keyof PreferenceValues, typeof QUIET_FIELDS[number]>] = values[key] as boolean
  }
  if (changed.some((key) => (QUIET_FIELDS as readonly string[]).includes(key))) {
    if (values.quietHoursEnabled && (!values.quietStart || !values.quietEnd || !values.quietTimezone)) return null
    patch.pushQuietHours = values.quietHoursEnabled
      ? { end: values.quietEnd, start: values.quietStart, timezone: values.quietTimezone }
      : null
  }
  return patch
}

/** The values a saved patch leaves behind: what the server holds after it. */
const withSavedPatch = (values: PreferenceValues, patch: UserPreferences): PreferenceValues => {
  const next = { ...values }
  for (const [key, value] of Object.entries(patch)) {
    if (key !== 'pushQuietHours' && typeof value === 'boolean') {
      Object.assign(next, { [key]: value })
    }
  }
  if (patch.pushQuietHours !== undefined) {
    next.quietHoursEnabled = patch.pushQuietHours !== null
    if (patch.pushQuietHours) {
      next.quietEnd = patch.pushQuietHours.end
      next.quietStart = patch.pushQuietHours.start
      next.quietTimezone = patch.pushQuietHours.timezone
    }
  }
  return next
}

export type NotificationPreferencesFormProps = {
  browserTimeZone: string
  /**
   * Required, never `| undefined`: the parent mounts this only once `me` has
   * loaded, keyed on `me.user.id`, and passes `me.user.preferences ?? {}` —
   * every field of `UserPreferences` is itself optional, so the empty object
   * is a valid "nothing saved yet" value. The fields read their initial state
   * straight from this prop, so a user switch (a new `key`) remounts the form
   * with the new user's values instead of needing a hydration effect to copy
   * them in after the fact.
   */
  preferences: UserPreferences
  updatePreferences: ReturnType<typeof useUpdatePreferences>
}

export const useNotificationPreferences = ({
  browserTimeZone, preferences, updatePreferences,
}: NotificationPreferencesFormProps) => {
  const { t } = useTranslation('settings')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const [values, setValues] = useState(() => valuesOf(preferences, browserTimeZone))
  // What the server holds as far as this form knows: read once, then every
  // change that saved.
  const saved = useRef(values)
  const [preferenceFeedback, setPreferenceFeedback] = useState<SettingsFeedback | null>(null)
  const { mutateAsync: updatePreferencesAsync } = updatePreferences
  const queue = usePatchQueue<UserPreferences>(
    async (patch) => {
      await updatePreferencesAsync(patch)
      saved.current = withSavedPatch(saved.current, patch)
      setPreferenceFeedback(null)
    },
    (_failed, error) => {
      setValues(saved.current)
      setPreferenceFeedback({
        kind: 'error',
        message: formErrorMessage(error, t('notifications.preferencesSaveFailed')),
      })
    },
  )

  const change = (next: Partial<PreferenceValues>) => {
    const merged = { ...values, ...next }
    setValues(merged)
    const patch = preferencesPatch(merged, Object.keys(next) as (keyof PreferenceValues)[])
    if (patch) queue.save(patch)
  }
  const switchTo = (key: keyof PreferenceValues) => (next: boolean) => change({ [key]: next })

  const timeZoneOptions = useMemo(
    () => getTimeZoneOptions(values.quietTimezone, browserTimeZone),
    [browserTimeZone, values.quietTimezone],
  )

  return { values, isOrganizationAdmin, change, switchTo, timeZoneOptions, preferenceFeedback, queue }
}
