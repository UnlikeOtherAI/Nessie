import { Skeleton } from '../../primitives/Skeleton'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { usePrivateMailboxRecipients, useTransferPrivateMailbox } from '../../../facades/mailbox-connections/hooks'
import type { Recipient } from '../../../lib/channel-compose-recipients'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { RecipientBar } from '../../shared/RecipientBar'

/** One person picker, followed by the owner's direct transfer action. */
export const PrivateMailboxTransfer = ({ connectionId, address, onTransferred, gmail = false }: {
  connectionId: string
  gmail?: boolean
  address: string
  onTransferred: () => void
}) => {
  const { t } = useTranslation('settingsConnections')
  const { token } = useAuthSession()
  const [open, setOpen] = useState(false)
  const [recipients, setRecipients] = useState<Recipient[]>([])
  const [error, setError] = useState<string | null>(null)
  const people = usePrivateMailboxRecipients(connectionId, open, gmail)
  const transfer = useTransferPrivateMailbox()
  const users = people.data?.users ?? []
  const selected = users.find((person) => person.id === recipients[0]?.id)
  const identified = Boolean(selected && (selected.displayName || selected.email))
  const close = () => { setOpen(false); setRecipients([]); setError(null) }
  return <>
    <button className="admin-button admin-button-secondary admin-button-compact"
      onClick={() => setOpen(true)} type="button">{t('mailboxTransfer.open')}</button>
    <Dialog dismissDisabled={transfer.isPending} onClose={close} open={open}
      title={t('mailboxTransfer.title', { address })}>
      <div className="grid gap-4">
        <p className="text-sm text-[color:var(--tx2)]">{t('mailboxTransfer.description')}</p>
        {people.isPending ? <Skeleton label={t('mailboxTransfer.loading')} variant="list" /> : people.isError ? (
          <FormError>{t('mailboxTransfer.rosterError')}</FormError>
        ) : users.length === 0 ? <p>{t('mailboxTransfer.empty')}</p> : (
          <RecipientBar agents={[]} autoFocus closeAfterSelection disabled={transfer.isPending}
            label={t('mailboxTransfer.to')} onChange={(next) => setRecipients(next.slice(-1))}
            placeholder={t('mailboxTransfer.search')} recipients={recipients} token={token} users={users} />
        )}
        {selected && identified ? <p className="text-sm text-[color:var(--tx2)]" role="status">
          {t(gmail ? 'mailboxTransfer.googleConsequence' : 'mailboxTransfer.consequence',
            { name: selected.displayName ?? selected.email })}
        </p> : null}
        {selected && !identified ? <FormError>{t('mailboxTransfer.recipientUnavailable')}</FormError> : null}
        <FormError>{error}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={transfer.isPending}
            onClick={close} type="button">{t('mailboxTransfer.cancel')}</button>
          <button className="admin-button admin-button-primary"
            disabled={!selected || !identified || transfer.isPending || people.isError}
            onClick={() => {
              if (!selected || !identified) return
              setError(null)
              transfer.mutate({ connectionId, recipientUserId: selected.id, gmail }, {
                onError: () => { setError(t('mailboxTransfer.failed')); void people.refetch() },
                onSuccess: () => { close(); onTransferred() },
              })
            }} type="button">
            {t(transfer.isPending ? 'mailboxTransfer.transferring'
              : gmail ? 'mailboxTransfer.request' : 'mailboxTransfer.transfer')}
          </button>
        </FormActions>
      </div>
    </Dialog>
  </>
}
