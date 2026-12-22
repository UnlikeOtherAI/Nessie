import { useGmailRequests } from './useGmailRequests'
import { FormError } from '../../shared/FormActions'
import { PrivateMailboxTransfer } from './PrivateMailboxTransfer'

type Source = { id: string; address: string }

export const GmailTransferRequests = ({ source }: { source?: Source }) => {
  const { t, rows, requests, error, busy, accept, decline } = useGmailRequests(source?.id)
  if (source && requests.isSuccess && !rows.length) return (
    <PrivateMailboxTransfer address={source.address} connectionId={source.id} gmail
      onTransferred={() => { void requests.refetch() }} />
  )
  if (!rows.length) return null
  return <div className="grid gap-3">
    {rows.map((row) => <div className="grid gap-2" key={row.id}>
      <p>{t(row.incoming ? 'mailboxTransfer.incoming' : 'mailboxTransfer.waiting', { address: row.address })}</p>
      <div className="flex flex-wrap gap-2">
        {row.incoming && <button className="admin-button admin-button-primary" disabled={busy} onClick={() => accept(row.id)} type="button">{t('mailboxTransfer.accept')}</button>}
        <button className="admin-button admin-button-secondary" disabled={busy} onClick={() => decline(row.id)} type="button">{t(row.incoming ? 'mailboxTransfer.decline' : 'mailboxTransfer.cancelRequest')}</button>
      </div>
    </div>)}
    {error && <FormError>{t('mailboxTransfer.failed')}</FormError>}
  </div>
}
