import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { usePrivateMailboxRecipients, useTransferPrivateMailbox } from '../../../facades/mailbox-connections/hooks'
import type { Recipient } from '../../../lib/channel-compose-recipients'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Button } from '../../primitives/Button'
import { Skeleton } from '../../primitives/Skeleton'
import { FormError } from '../../shared/FormActions'
import { FormDialog } from '../../shared/FormDialog'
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
  return (
    <>
      <Button compact onClick={() => setOpen(true)}>{t('mailboxTransfer.open')}</Button>
      <FormDialog
        cancelLabel={t('mailboxTransfer.cancel')}
        error={error}
        largeClose={false}
        onClose={close}
        onSubmit={(event) => {
          event.preventDefault()
          if (!selected || !identified) return
          setError(null)
          transfer.mutate({ connectionId, recipientUserId: selected.id, gmail }, {
            onError: () => { setError(t('mailboxTransfer.failed')); void people.refetch() },
            onSuccess: () => { close(); onTransferred() },
          })
        }}
        open={open}
        pending={transfer.isPending}
        pendingLabel={t('mailboxTransfer.transferring')}
        submitDisabled={!selected || !identified || people.isError}
        submitLabel={t(gmail ? 'mailboxTransfer.request' : 'mailboxTransfer.transfer')}
        title={t('mailboxTransfer.title', { address })}
      >
        <p className="text-sm text-[color:var(--tx2)]">{t('mailboxTransfer.description')}</p>
        {people.isPending ? <Skeleton label={t('mailboxTransfer.loading')} variant="list" /> : people.isError ? (
          <FormError>{t('mailboxTransfer.rosterError')}</FormError>
        ) : users.length === 0 ? <p>{t('mailboxTransfer.empty')}</p> : (
          <RecipientBar agents={[]} autoFocus closeAfterSelection disabled={transfer.isPending}
            label={t('mailboxTransfer.to')} onChange={(next) => setRecipients(next.slice(-1))}
            placeholder={t('mailboxTransfer.search')} recipients={recipients} token={token} users={users} />
        )}
        {selected && identified ? (
          <p className="text-sm text-[color:var(--tx2)]" role="status">
            {t(gmail ? 'mailboxTransfer.googleConsequence' : 'mailboxTransfer.consequence',
              { name: selected.displayName ?? selected.email })}
          </p>
        ) : null}
        {selected && !identified ? <FormError>{t('mailboxTransfer.recipientUnavailable')}</FormError> : null}
      </FormDialog>
    </>
  )
}
