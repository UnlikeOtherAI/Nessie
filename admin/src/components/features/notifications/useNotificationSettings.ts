import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUpdatePreferences } from '../../../facades/auth/hooks'
import { useChannels, useSetChannelMute } from '../../../facades/channels/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useFocusMode } from '../../../providers/FocusModeProvider'
import type { SettingsFeedback } from '../../shared/settings-feedback'
import { conversationName } from './muted-conversations'

const getBrowserTimeZone = (): string =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

export const useNotificationSettings = () => {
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

  // Unmute leaves the list at once; a failed save puts the row back and says why.
  const unmute = async (channelId: string) => {
    const channel = channels.find((candidate) => candidate.id === channelId)
    const name = channel ? conversationName(channel) : t('notifications.mutedLabel')
    setChannelFeedback(null)
    setChannelMuteOverrides((current) => ({ ...current, [channelId]: false }))

    try {
      await setChannelMute.mutateAsync({ channelId, muted: false })
      setChannelFeedback({ kind: 'success', message: t('notifications.unmutedSuccess', { name }) })
    } catch (error) {
      setChannelFeedback({
        kind: 'error',
        message: formErrorMessage(error, t('notifications.unmuteFailed', { name })),
      })
    } finally {
      // The cache now owns this row. A later change on another device must reach the open list.
      setChannelMuteOverrides((current) => {
        const remaining = { ...current }
        delete remaining[channelId]
        return remaining
      })
    }
  }

  return {
    me, focusModeEnabled, setFocusModeEnabled, focusModeUpdating, channelsQuery, channels,
    browserTimeZone, updatePreferences, setChannelMute, channelFeedback, channelMuteOverrides, unmute,
  }
}
