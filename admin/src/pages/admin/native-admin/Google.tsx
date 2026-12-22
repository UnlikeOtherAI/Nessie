import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccounts } from '../../../facades/accounts/hooks'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useConnectionLanding } from '../../../components/features/comms/useConnectionLanding'
import { useGmailRequests } from '../../../components/features/mailbox-connections/useGmailRequests'
import { useAccountRows } from './AccountRows'
import { AdminContent, useAdminList } from './AdminContent'
import { ConsentPicker } from './ConsentPicker'

const stay = () => undefined

export default function Google({ publish }: AdminPublisher) {
  const { t } = useTranslation('settingsConnections')
  const { state } = useAdminList()
  const accounts = useAccounts('me')
  const transfers = useTransferItems()
  const accountRows = useAccountRows()
  const [adding, setAdding] = useState(false)
  const { notice } = useConnectionLanding('mail', stay)
  const title = t('googlePage.title')
  const items: AdminItem[] = [{ id: 'description', kind: 'notice', label: t('googlePage.description') }]
  items.push(...transfers)
  if (notice) items.push({ id: 'notice', kind: 'notice', label: notice.message })
  const pending = state(accounts, t('page.accountListError'))
  if (pending) return <AdminContent publish={publish} title={title} items={[...items, ...pending]} />
  const google = accounts.data?.accounts.filter(account => account.kind === 'comms' && account.service === 'google') ?? []
  if (!google.length) return <ConsentPicker provider="google" publish={publish} title={title} items={items} />
  items.push({ id: 'connect', kind: 'button', primary: true, label: t('googlePage.connect'), run: () => setAdding(true) },
    { id: 'accounts', kind: 'row', label: t('googlePage.accounts') }, ...accountRows(google))
  if (adding) return <ConsentPicker provider="google" publish={publish} title={title} items={items}
    dialog={{ title: t('googlePage.connect'), close: () => setAdding(false) }} />
  return <AdminContent publish={publish} title={title} items={items} />
}

export function useTransferItems() {
  const { t } = useTranslation('settingsConnections')
  const requests = useGmailRequests()
  const items: AdminItem[] = []
  for (const [index, row] of requests.rows.entries()) {
    items.push({ id: 'transfer-' + index, kind: 'row', label: t('mailboxTransfer.incoming', { address: row.address }) },
      { id: 'accept-' + index, kind: 'button', label: t('mailboxTransfer.accept'), disabled: requests.busy,
        run: () => requests.accept(row.id) },
      { id: 'decline-' + index, kind: 'button', label: t('mailboxTransfer.decline'), disabled: requests.busy,
        run: () => requests.decline(row.id) })
  }
  if (requests.error) items.push({ id: 'transfer-error', kind: 'notice', tone: 'danger', label: t('mailboxTransfer.failed') })
  return items
}
