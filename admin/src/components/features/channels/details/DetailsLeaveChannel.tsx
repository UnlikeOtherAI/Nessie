import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useRemoveChannelMember } from '../../../../facades/channels/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type { ChannelRecord } from '../../../../lib/api-client'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { FormError } from '../../../shared/FormActions'
import { ChannelActionButton } from '../../../shared/interface/ChannelActionButton'

/**
 * Leaving a room, the last of General. It is the member removal aimed at
 * oneself, the same call the iPhone and Android apps make, with the same
 * question before it. The conversation is closed afterwards: a protected room
 * can no longer be read.
 */
export const DetailsLeaveChannel = ({ channel, currentUserId }: {
  channel: ChannelRecord
  currentUserId: string
}) => {
  const { t } = useTranslation(['channels', 'common'])
  const navigate = useOpenRoute()
  const removeMember = useRemoveChannelMember()
  const [confirming, setConfirming] = useState(false)

  const leave = async () => {
    try {
      // Awaited rather than a mutate callback: the refreshed channel can
      // unmount this panel before a callback would run.
      await removeMember.mutateAsync({ channelId: channel.id, userId: currentUserId })
      void navigate('/channels', { replace: true })
    } catch {
      // The refusal is shown from the mutation's own error.
      setConfirming(false)
    }
  }

  return (
    <div className="grid gap-3 border-t border-[color:var(--sep)] pt-5">
      <FormError>
        {removeMember.error ? formErrorMessage(removeMember.error, t('overhaul.leaveChannelFailed')) : undefined}
      </FormError>
      <div className="flex flex-wrap gap-2">
        <ChannelActionButton
          className="admin-button admin-button-secondary admin-button-danger"
          disabled={removeMember.isPending}
          onClick={() => setConfirming(true)}
          type="button"
        >
          {t('overhaul.leaveChannel')}
        </ChannelActionButton>
      </div>
      <ConfirmDialog
        body={t('overhaul.leaveChannelBody')}
        cancelLabel={t('cancel', { ns: 'common' })}
        confirmLabel={t('overhaul.leaveChannel')}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() => void leave()}
        open={confirming}
        pending={removeMember.isPending}
        title={t('overhaul.leaveChannelQuestion')}
      />
    </div>
  )
}
