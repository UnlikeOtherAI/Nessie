import { useTranslation } from 'react-i18next'
import { useNotificationSettings } from '../../components/features/notifications/useNotificationSettings'
import {
  MutedConversationsList,
  mutedConversations,
} from './notifications/MutedConversationsSection'
import { NotificationPreferencesForm } from './notifications/NotificationPreferencesForm'
import { SupervisorAlertKindsSection } from '../../components/features/supervision/SupervisorAlertKindsSection'
import { FeedbackBanner } from './FeedbackBanner'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { Switch } from '../../components/primitives/Switch'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'

type NotificationsSettingsProps = {
  /** `page` is the Notifications screen; `section` is the same groups inside Profile. */
  frame: 'page' | 'section'
}

const NotificationsSettings = ({ frame }: NotificationsSettingsProps) => {
  const { t } = useTranslation('settings')
  const {
    me, focusModeEnabled, setFocusModeEnabled, focusModeUpdating, channelsQuery, channels,
    browserTimeZone, updatePreferences, setChannelMute, channelFeedback, channelMuteOverrides, unmute,
  } = useNotificationSettings()
  if (!me) return null

  const content = (
    <div className="settings-content-stack">
      {/* Focus Mode reads its own provider (not `me.user.preferences`) and
          stays mounted across a user switch, so it lives outside the
          preferences form's `key={me.user.id}` remount boundary below. */}
      <div className="settings-content-stack">
        <SettingsGroup title={t('notifications.focusMode')}>
          <SettingsRow layout="compact-action" description={focusModeEnabled
            ? t('notifications.focusEnabledDescription')
            : t('notifications.focusDisabledDescription')} title={t('notifications.pauseDistractions')}>
            <Switch
              checked={focusModeEnabled}
              disabled={focusModeUpdating}
              label={t('notifications.toggleFocus')}
              onChange={setFocusModeEnabled}
            />
          </SettingsRow>
        </SettingsGroup>

        <NotificationPreferencesForm
          browserTimeZone={browserTimeZone}
          key={me.user.id}
          preferences={me.user.preferences ?? {}}
          updatePreferences={updatePreferences}
        />
        <SupervisorAlertKindsSection
          preferences={me.user.preferences ?? {}}
          updatePreferences={updatePreferences}
        />
      </div>

      <SettingsGroup title={t('notifications.mutedLabel')}>
        <div className="settings-group-inset">
          <QueryState
            className="py-4"
            errorLabel={t('notifications.mutedLoadFailed')}
            loadingLabel={t('notifications.mutedLoading')}
            query={channelsQuery}
          >
            {() => (
              <MutedConversationsList
                conversations={mutedConversations(channels, channelMuteOverrides)}
                onUnmute={(channelId) => void unmute(channelId)}
                pendingId={setChannelMute.isPending ? setChannelMute.variables?.channelId ?? null : null}
              />
            )}
          </QueryState>
        </div>
        <div className="settings-group-feedback">
          <FeedbackBanner feedback={channelFeedback} />
        </div>
      </SettingsGroup>
    </div>
  )

  // Every preference saves as it is changed, so neither frame has a Save.
  if (frame === 'section') {
    return (
      <div className="settings-content-stack" data-testid="profile-notifications">
        {content}
      </div>
    )
  }

  return (
    <SettingsPanel eyebrow={t('security.yourSettings')} title={t('notifications.title')}>
      {content}
    </SettingsPanel>
  )
}

export const NotificationsPage = () => <NotificationsSettings frame="page" />

/** The same notification groups as part of the Profile page. */
export const NotificationsSection = () => <NotificationsSettings frame="section" />
