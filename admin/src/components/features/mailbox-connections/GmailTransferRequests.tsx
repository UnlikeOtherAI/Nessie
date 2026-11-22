import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useCancelGmailTransfer, useGmailTransfers } from '../../../facades/mailbox-connections/hooks'
import { FormError } from '../../shared/FormActions'
import { PrivateMailboxTransfer } from './PrivateMailboxTransfer'

type Source = { id: string; address: string }

export const GmailTransferRequests = ({ source }: { source?: Source }) => {
  const { t } = useTranslation('settingsConnections')
  const requests = useGmailTransfers()
  const cancel = useCancelGmailTransfer()
  const signIn = useAuthorizeCommsConnection()
  const [error, setError] = useState(false)
  const rows = requests.data?.transfers.filter((row) => source ? row.sourceId === source.id : row.incoming) ?? []
  const busy = cancel.isPending || signIn.isPending
  if (source && requests.isSuccess && !rows.length) return (
    <PrivateMailboxTransfer address={source.address} connectionId={source.id} gmail
      onTransferred={() => { void requests.refetch() }} />
  )
  if (!rows.length) return null
  return <div className="grid gap-3">
    {rows.map((row) => <div className="grid gap-2" key={row.id}>
      <p>{t(row.incoming ? 'mailboxTransfer.incoming' : 'mailboxTransfer.waiting', { address: row.address })}</p>
      <div className="flex flex-wrap gap-2">
        {row.incoming && <button className="admin-button admin-button-primary" disabled={busy} onClick={() => {
          setError(false)
          void signIn.authorize({ provider: 'google', mailboxTransferId: row.id,
            returnTo: window.location.origin + window.location.pathname }).catch(() => setError(true))
        }} type="button">{t('mailboxTransfer.accept')}</button>}
        <button className="admin-button admin-button-secondary" disabled={busy} onClick={() => {
          setError(false)
          cancel.mutate(row.id, { onError: () => setError(true) })
        }} type="button">{t(row.incoming ? 'mailboxTransfer.decline' : 'mailboxTransfer.cancelRequest')}</button>
      </div>
    </div>)}
    {error && <FormError>{t('mailboxTransfer.failed')}</FormError>}
  </div>
}
