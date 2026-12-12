import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UserPreferences } from '@nessie/schemas'
import { useIsOrganizationAdmin, type useUpdatePreferences } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { usePatchQueue } from '../../../hooks/usePatchQueue'
import { requestNotificationPermission } from '../../../facades/notifications/permission'
import { isReactNativeWebView } from '../../../lib/native-shell'
import { Switch } from '../../../components/primitives/Switch'
import { FeedbackBanner, type SettingsFeedback } from '../FeedbackBanner'
import { BrowserNotificationsSection } from './BrowserNotificationsSection'
import { PushPreferenceCard } from './notification-preference-controls'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'
import { FieldLabel } from '../../../components/primitives/FieldLabel'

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

type NotificationPreferencesFormProps = {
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

/**
 * The notification preferences: push toggles, quiet hours, and browser (Web
 * Push) notifications. Each change saves as it is made — a switch when it is
 * pressed, a quiet-hours time once it is a whole time — through the one
 * queued PATCH, and a refusal draws the fields back to what was last saved.
 */
export const NotificationPreferencesForm = ({
  browserTimeZone,
  preferences,
  updatePreferences,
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

  return (
    <div className="settings-content-stack" id="notification-preferences-form">
      <PushPreferenceCard
        disabled={false}
        pushAssignedWork={values.pushAssignedWork}
        pushBudgetAlerts={values.pushBudgetAlerts}
        pushClientsAttention={values.pushClientsAttention}
        pushCodingSessions={values.pushCodingSessions}
        pushTriggerHealth={values.pushTriggerHealth}
        pushEnabled={values.pushEnabled}
        pushMentions={values.pushMentions}
        pushMessages={values.pushMessages}
        pushShowMessagePreviews={values.pushShowMessagePreviews}
        pushPublishedKnowledge={values.pushPublishedKnowledge}
        setPushAssignedWork={switchTo('pushAssignedWork')}
        setPushBudgetAlerts={switchTo('pushBudgetAlerts')}
        setPushClientsAttention={switchTo('pushClientsAttention')}
        setPushCodingSessions={switchTo('pushCodingSessions')}
        showBudgetAlerts={isOrganizationAdmin}
        setPushTriggerHealth={switchTo('pushTriggerHealth')}
        setPushEnabled={(next) => {
          change({ pushEnabled: next })
          // A real tap on the switch, so it carries the gesture the browser's
          // permission prompt needs, on every surface but the native shell,
          // which registers for push through its own native path.
          if (next && !isReactNativeWebView()) {
            requestNotificationPermission()
          }
        }}
        setPushMentions={switchTo('pushMentions')}
        setPushMessages={switchTo('pushMessages')}
        setPushShowMessagePreviews={switchTo('pushShowMessagePreviews')}
        setPushPublishedKnowledge={switchTo('pushPublishedKnowledge')}
      />

      <SettingsGroup title={t('notifications.quietHours')}>
        <SettingsRow
          description={values.quietHoursEnabled ? t('common.enabled') : t('common.disabled')}
          title={t('notifications.quietHours')}
        >
          <Switch
            checked={values.quietHoursEnabled}
            label={t('notifications.toggleQuietHours')}
            onChange={switchTo('quietHoursEnabled')}
          />
        </SettingsRow>
        <SettingsRow title={t('notifications.schedule')}>
          <div className="grid w-full gap-3 md:grid-cols-3">
          <FieldLabel className="grid gap-1" htmlFor="notification-quiet-start">
            {t('notifications.start')}
            <input
              className="admin-input"
              disabled={!values.quietHoursEnabled}
              id="notification-quiet-start"
              onChange={(event) => change({ quietStart: event.target.value })}
              required={values.quietHoursEnabled}
              type="time"
              value={values.quietStart}
            />
          </FieldLabel>
          <FieldLabel className="grid gap-1" htmlFor="notification-quiet-end">
            {t('notifications.end')}
            <input
              className="admin-input"
              disabled={!values.quietHoursEnabled}
              id="notification-quiet-end"
              onChange={(event) => change({ quietEnd: event.target.value })}
              required={values.quietHoursEnabled}
              type="time"
              value={values.quietEnd}
            />
          </FieldLabel>
          <FieldLabel className="grid gap-1" htmlFor="notification-quiet-timezone">
            {t('notifications.timezone')}
            <select
              className="admin-input"
              disabled={!values.quietHoursEnabled}
              id="notification-quiet-timezone"
              onChange={(event) => change({ quietTimezone: event.target.value })}
              required={values.quietHoursEnabled}
              value={values.quietTimezone}
            >
              {timeZoneOptions.map((timeZone) => (
                <option key={timeZone} value={timeZone}>
                  {timeZone}
                </option>
              ))}
            </select>
          </FieldLabel>
          </div>
        </SettingsRow>
      </SettingsGroup>

      <BrowserNotificationsSection />

      <p className="h-4 text-xs text-[color:var(--tx3)]" role="status">
        {queue.saving ? t('common.saving') : ''}
      </p>
      <FeedbackBanner feedback={preferenceFeedback} />
    </div>
  )
}
