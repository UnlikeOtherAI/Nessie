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
import { SectionLabel } from '../../components/primitives/SectionLabel'
import { Switch } from '../../components/primitives/Switch'
import { Card } from '../../components/shared/Card'
import { QueryState } from '../../components/shared/QueryState'

const getBrowserTimeZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

export const NotificationsPage = () => {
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

  return (
    <SettingsPanel
      eyebrow={t('security.yourSettings')}
      title={t('notifications.title')}
      actions={[
        {
          disabled: updatePreferences.isPending,
          form: 'notification-preferences-form',
          id: 'save-preferences',
          label: updatePreferences.isPending ? t('common.saving') : t('notifications.savePreferences'),
          onSelect: () => undefined,
          primary: true,
          priority: 100,
          submit: true,
        } satisfies PageHeaderAction,
      ]}
    >
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)]">
        {/* Focus Mode reads its own provider (not `me.user.preferences`) and
            stays mounted across a user switch, so it lives outside the
            preferences form's `key={me.user.id}` remount boundary below. */}
        <div className="grid gap-4">
          <section className="admin-card p-4">
            <SectionLabel>{t('notifications.focusMode')}</SectionLabel>
            <div className="mt-4 flex items-center justify-between gap-4">
              <div>
                <div className="font-semibold text-[color:var(--tx)]">{t('notifications.pauseDistractions')}</div>
                <div className="mt-1 text-sm text-[color:var(--tx2)]">
                  {focusModeEnabled
                    ? t('notifications.focusEnabledDescription')
                    : t('notifications.focusDisabledDescription')}
                </div>
              </div>
              <Switch
                checked={focusModeEnabled}
                disabled={focusModeUpdating}
                label={t('notifications.toggleFocus')}
                onChange={setFocusModeEnabled}
              />
            </div>
          </section>

          <NotificationPreferencesForm
            browserTimeZone={browserTimeZone}
            key={me.user.id}
            preferences={me.user.preferences ?? {}}
            updatePreferences={updatePreferences}
          />
        </div>

        <Card variant="section">
          <SectionLabel>{t('notifications.mutedLabel')}</SectionLabel>
          <div className="mt-4">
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
          <div className="mt-3">
            <FeedbackBanner feedback={channelFeedback} />
          </div>
        </Card>
      </div>
    </SettingsPanel>
  )
}
