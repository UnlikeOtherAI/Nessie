import { useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { requestNotificationPermission } from '../../../facades/notifications/permission'
import { isReactNativeWebView } from '../../../lib/native-shell'
import { Switch } from '../../../components/primitives/Switch'
import { FeedbackBanner } from '../FeedbackBanner'
import { BrowserNotificationsSection } from './BrowserNotificationsSection'
import { LiveProgressSection } from './LiveProgressSection'
import { PushPreferenceCard } from './notification-preference-controls'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'
import { FieldLabel } from '../../../components/primitives/FieldLabel'
import { useNotificationPreferences, type NotificationPreferencesFormProps } from '../../../components/features/notifications/useNotificationPreferences'
export { preferencesPatch } from '../../../components/features/notifications/useNotificationPreferences'

type QuietTime = 'quietStart' | 'quietEnd'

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
  const { values, isOrganizationAdmin, change, switchTo, timeZoneOptions, preferenceFeedback, queue } =
    useNotificationPreferences({ browserTimeZone, preferences, updatePreferences })
  // A time input reports '' while only part of the time is filled in. Keep
  // that draft local so every other action still has a complete schedule.
  const [incompleteTime, setIncompleteTime] = useState<QuietTime | null>(null)
  const timeInput = (field: QuietTime) => ({
    disabled: !values.quietHoursEnabled,
    required: values.quietHoursEnabled,
    value: incompleteTime === field ? '' : values[field],
    onBlur: () => setIncompleteTime(null),
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const time = event.currentTarget.value
      setIncompleteTime(time ? null : field)
      if (time) change({ [field]: time })
    },
  })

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

      <LiveProgressSection
        allowed={values.pushLiveProgress}
        onAllow={switchTo('pushLiveProgress')}
        pushEnabled={values.pushEnabled}
      />

      <SettingsGroup title={t('notifications.quietHours')}>
        <SettingsRow
          description={values.quietHoursEnabled ? t('common.enabled') : t('common.disabled')}
          title={t('notifications.quietHours')}
        >
          <Switch
            checked={values.quietHoursEnabled}
            label={t('notifications.toggleQuietHours')}
            onChange={(quietHoursEnabled) => {
              setIncompleteTime(null)
              change({ quietHoursEnabled })
            }}
          />
        </SettingsRow>
        <SettingsRow title={t('notifications.schedule')}>
          <div className="grid w-full gap-3 md:grid-cols-3">
          <FieldLabel className="grid gap-1" htmlFor="notification-quiet-start">
            {t('notifications.start')}
            <input className="admin-input" id="notification-quiet-start" type="time" {...timeInput('quietStart')} />
          </FieldLabel>
          <FieldLabel className="grid gap-1" htmlFor="notification-quiet-end">
            {t('notifications.end')}
            <input className="admin-input" id="notification-quiet-end" type="time" {...timeInput('quietEnd')} />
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
