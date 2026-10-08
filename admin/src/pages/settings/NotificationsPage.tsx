import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdatePreferences } from '../../facades/auth/hooks'
import { useChannels, useSetChannelMute } from '../../facades/channels/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFocusMode } from '../../providers/FocusModeProvider'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import {
  conversationName,
  MutedConversationsList,
  mutedConversations,
} from './notifications/MutedConversationsSection'
import { NotificationPreferencesForm } from './notifications/NotificationPreferencesForm'
import { FeedbackBanner, type SettingsFeedback } from './FeedbackBanner'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { Switch } from '../../components/primitives/Switch'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'

const getBrowserTimeZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

type NotificationsSettingsProps = {
  /** `page` is the Notifications screen; `section` is the same groups inside Profile. */
  frame: 'page' | 'section'
}

const NotificationsSettings = ({ frame }: NotificationsSettingsProps) => {
  const { t } = useTranslation('settings')
  const { me } = useAuthSession()
  const { focusModeEnabled, setFocusModeEnabled, updating: focusModeUpdating } = useFocusMode()
  const channelsQuery = useChannels()
  const channels = channelsQuery.data ?? []
  const browserTimeZone = useMemo(() => getBrowserTimeZone(), [])
  const updatePreferences = useUpdatePreferences()
  const setChannelMute = useSetChannelMute()

  const [channelFeedback, setChannelFeedback] = useState<SettingsFeedback | null>(null)
  const [channelMuteOverrides, setChannelMuteOverrides] = useState<Record<string, boolean>>({})

  if (!me) {
    return null
  }

  // Unmute leaves the list at once; a failed save puts the row back and says why.
  const unmute = async (channelId: string) => {
    const channel = channels.find((candidate) => candidate.id === channelId)
    const name = channel ? conversationName(channel) : t('notifications.mutedLabel')
    setChannelFeedback(null)
    setChannelMuteOverrides((current) => ({ ...current, [channelId]: false }))

    try {
      const result = await setChannelMute.mutateAsync({ channelId, muted: false })
      setChannelMuteOverrides((current) => ({ ...current, [channelId]: result.muted }))
      setChannelFeedback({ kind: 'success', message: t('notifications.unmutedSuccess', { name }) })
    } catch (error) {
      setChannelMuteOverrides((current) => ({ ...current, [channelId]: true }))
      setChannelFeedback({
        kind: 'error',
        message: formErrorMessage(error, t('notifications.unmuteFailed', { name })),
      })
    }
  }

  const saveLabel = updatePreferences.isPending ? t('common.saving') : t('notifications.savePreferences')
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

  // Inside Profile there is no header of its own to hold Save, so the form's
  // button sits under the groups it saves.
  if (frame === 'section') {
    return (
      <div className="settings-content-stack" data-testid="profile-notifications">
        {content}
        <div className="flex justify-end">
          <button className="admin-button admin-button-primary" disabled={updatePreferences.isPending}
            form="notification-preferences-form" type="submit">
            {saveLabel}
          </button>
        </div>
      </div>
    )
  }

  return (
    <SettingsPanel
      eyebrow={t('security.yourSettings')}
      title={t('notifications.title')}
      actions={[
        {
          disabled: updatePreferences.isPending,
          form: 'notification-preferences-form',
          id: 'save-preferences',
          label: saveLabel,
          onSelect: () => undefined,
          primary: true,
          priority: 100,
          submit: true,
        } satisfies PageHeaderAction,
      ]}
    >
      {content}
    </SettingsPanel>
  )
}

export const NotificationsPage = () => <NotificationsSettings frame="page" />

/** The same notification groups as part of the Profile page. */
export const NotificationsSection = () => <NotificationsSettings frame="section" />
