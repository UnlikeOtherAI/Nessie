import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { Button } from '../../components/primitives/Button'
import { ConfirmMutationDialog } from '../../components/shared/ConfirmMutationDialog'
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

  return (
    <section aria-label={t('accounts.disconnect.action')} className="space-y-2 border-t border-[color:var(--sep)] py-4">
      <Button compact onClick={() => setConfirming(true)} variant="danger">
        {t('accounts.disconnect.action')}
      </Button>
      <ConfirmMutationDialog
        body={t('accounts.disconnect.body', { label: endpoint.label })}
        cancelLabel={tCommon('cancel')}
        confirmLabel={t('accounts.disconnect.action')}
        errorFallback={t('accounts.disconnect.error')}
        mutation={disconnect}
        onClose={() => setConfirming(false)}
        open={confirming}
        title={t('accounts.disconnect.title', { label: endpoint.label })}
        variables={undefined}
      />
    </section>
  )
}
