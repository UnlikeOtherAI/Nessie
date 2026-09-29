import { useTranslation } from 'react-i18next'
import { useSetChannelMute } from '../../../../facades/channels/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type { ChannelRecord } from '../../../../lib/api-client'
import { FormError } from '../../../shared/FormActions'
import { DetailsSwitchRow } from '../../../shared/DetailsSwitchRow'
import { isRoom } from './details-sections'

/**
 * Details › Notifications: mute this conversation, for this reader only.
 * Muting stops push notifications and never the alert row an @mention writes
 * (docs/standards/user-alerts.md), and it is a membership setting — the route
 * answers somebody who has not joined a room with 404 — so a reader outside a
 * room sees the switch disabled and is told how to get it. A room with
 * mandatory announcements has nothing to mute: its administrators' posts reach
 * everyone in scope whatever a member chooses (user-alerts.md).
 */
export const DetailsNotifications = ({ channel }: { channel: ChannelRecord }) => {
  const { t } = useTranslation('channels')
  const setMute = useSetChannelMute()
  const member = !isRoom(channel) || channel.viewerIsMember === true
  const muted = channel.muted === true

  if (channel.mandatoryAnnouncements === true) {
    return (
      <div className="grid gap-0.5" role="status">
        <span className="text-sm font-semibold text-[color:var(--tx)]">{t('overhaul.notificationsAlwaysOn')}</span>
        <span className="text-sm text-[color:var(--tx2)]">
          {t('overhaul.adminAlertsScope')}
        </span>
      </div>
    )
  }

  return (
    <div className="grid gap-3">
      <DetailsSwitchRow
        checked={muted}
        description={muted
          ? t('overhaul.mutedDescription')
          : t('overhaul.notifiedDescription')}
        disabled={!member || setMute.isPending}
        label={t('overhaul.muteConversation')}
        onChange={(next) => setMute.mutate({ channelId: channel.id, muted: next })}
      />
      {!member ? (
        <p className="text-sm text-[color:var(--tx3)]">{t('overhaul.joinToChooseNotifications')}</p>
      ) : null}
      <FormError>
        {setMute.error ? formErrorMessage(setMute.error, t('overhaul.notificationsFailed')) : undefined}
      </FormError>
    </div>
  )
}
