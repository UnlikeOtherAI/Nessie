import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { useDisconnectCommsEndpoint } from '../../facades/comms/meta'

/**
 * Stops a Facebook or Instagram channel, a WhatsApp number, a shared Gmail or
 * a Clients-only mailbox. The page stays where it is and reads Disconnected
 * afterwards: the conversations are still in the Inbox, and the channel can be
 * connected again from the same place.
 */
export const ChannelDisconnectSection = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  const { t: tCommon } = useTranslation('common')
  const disconnect = useDisconnectCommsEndpoint(endpoint.id)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')

  const confirm = async () => {
    setError('')
    try {
      await disconnect.mutateAsync()
      setConfirming(false)
    } catch {
      setConfirming(false)
      setError(t('accounts.disconnect.error'))
    }
  }

  return (
    <section aria-label={t('accounts.disconnect.action')} className="space-y-2 border-t border-[color:var(--sep)] py-4">
      <button
        className="admin-button admin-button-secondary admin-button-danger admin-button-compact"
        onClick={() => setConfirming(true)}
        type="button"
      >
        {t('accounts.disconnect.action')}
      </button>
      {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      <ConfirmDialog
        body={t('accounts.disconnect.body', { label: endpoint.label })}
        cancelLabel={tCommon('cancel')}
        confirmLabel={t('accounts.disconnect.action')}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() => void confirm()}
        open={confirming}
        pending={disconnect.isPending}
        title={t('accounts.disconnect.title', { label: endpoint.label })}
      />
    </section>
  )
}
