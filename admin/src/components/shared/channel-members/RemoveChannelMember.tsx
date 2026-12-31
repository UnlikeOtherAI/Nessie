import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../primitives/icons'
import { ConfirmDialog } from '../ConfirmDialog'
import { ChannelActionButton } from '../interface/ChannelActionButton'

/** Removing a person or an agent changes who can take part in this channel. */
export function RemoveChannelMember({ name, onRemove, pending, testId }: {
  name: string
  onRemove: () => void
  pending: boolean
  testId?: string
}) {
  const { t } = useTranslation(['channels', 'common'])
  const [confirming, setConfirming] = useState(false)
  const label = t('overhaul.removeAgentFromChannel', { name })
  return (
    <>
      <ChannelActionButton
        aria-label={label}
        nativeLabel={label}
        nativeIcon="remove"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-[color:var(--tx3)] hover:bg-[color:var(--danger-soft)] hover:text-[color:var(--danger-text)]"
        data-testid={testId}
        disabled={pending}
        onClick={() => setConfirming(true)}
        title={label}
        type="button"
      >
        <Icon name="x" size="sm" />
      </ChannelActionButton>
      {confirming ? (
        <ConfirmDialog
          blocking
          cancelLabel={t('common:cancel')}
          confirmLabel={t('overhaul.removeFromChannel')}
          destructive
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            onRemove()
          }}
          open
          pending={pending}
          title={t('overhaul.removeMemberQuestion', { name })}
        />
      ) : null}
    </>
  )
}
