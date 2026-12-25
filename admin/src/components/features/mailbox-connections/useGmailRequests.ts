import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useCancelGmailTransfer, useGmailTransfers } from '../../../facades/mailbox-connections/hooks'

export function useGmailRequests(sourceId?: string) {
  const { t } = useTranslation('settingsConnections')
  const requests = useGmailTransfers()
  const cancel = useCancelGmailTransfer()
  const signIn = useAuthorizeCommsConnection()
  const [error, setError] = useState(false)
  const rows = requests.data?.transfers.filter((row) => sourceId ? row.sourceId === sourceId : row.incoming) ?? []
  const busy = cancel.isPending || signIn.isPending
  const accept = (id: string) => {
    if (busy || !rows.some(row => row.id === id && row.incoming)) return
    setError(false)
    void signIn.authorize({ provider: 'google', mailboxTransferId: id,
      returnTo: window.location.origin + window.location.pathname }).catch(() => setError(true))
  }
  const decline = (id: string) => {
    if (busy || !rows.some(row => row.id === id)) return
    setError(false)
    cancel.mutate(id, { onError: () => setError(true) })
  }
  return { t, rows, requests, error, busy, accept, decline }
}
