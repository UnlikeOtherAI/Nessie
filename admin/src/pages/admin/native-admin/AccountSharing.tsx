import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { usePrivateMailboxRecipients, useTransferPrivateMailbox } from '../../../facades/mailbox-connections/hooks'
import type { PrivateMailSource } from '../../../facades/mailbox-connections/sharing'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useShareMailbox } from '../../../components/features/mailbox-connections/ShareMailbox'
import { useGmailRequests } from '../../../components/features/mailbox-connections/useGmailRequests'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

type MailProps = AccountFrame & { source: PrivateMailSource }

export function Sharing({ source, children, reviewed, onDismiss, ...frame }: MailProps & {
  reviewed: boolean; onDismiss: () => void
  children: (content: AccountFrame, permissions?: boolean) => ReactElement
}) {
  const [permissions, showPermissions] = useState(false)
  const {
    t, team, allowed, open, setOpen, failed, cancel, confirm, busy, review, checked, pending, needsPassword, action,
  } = useShareMailbox(source, { reviewed, onDismiss, onPermissions: () => showPermissions(true) })
  if (!team || !allowed) return children(frame)
  const launch = t('mailShare.start', { team })
  const items: AdminItem[] = [...frame.items, { id: 'share', kind: 'button', label: launch, run: () => { showPermissions(false); setOpen(true) } }]
  if (!open) return children({ ...frame, items }, permissions)
  const body: AdminItem[] = []
  const close = () => void cancel()
  if (review.isError) body.push({ id: 'error', kind: 'notice', label: t('mailShare.failed'), tone: 'danger' })
  else if (!checked) body.push({ id: 'loading', kind: 'loading', label: t('page.accountListLoading') })
  else {
    const address = checked.address
    if (checked.endpointId) body.push({ id: 'shared', kind: 'notice', label: t('mailShare.alreadyShared', { address, team }) })
    else {
      body.push({ id: 'audience', kind: 'notice', label: t('mailShare.audience', { address, team }) },
        { id: 'retention', kind: 'notice', tone: 'warning', label: t('mailShare.retention') + ' ' + t('mailShare.oneWay') })
      if (source.kind === 'gmail') body.push({ id: 'scope', kind: 'notice', label: t('mailShare.googleScope') })
      if (pending && !pending.verified) body.push({ id: 'sent', kind: 'notice', label: t('mailShare.sent', { address }) })
    }
    if (failed) body.push({ id: 'failure', kind: 'notice', label: t(`mailShare.${failed}`), tone: 'danger' })
    const label = t(`mailShare.${action}`, { team })
    if (needsPassword) body.push({ id: 'share-password', form: 'share', kind: 'secret', required: true,
      label: t('mailShare.password'), limit: 1024 },
    { id: 'confirm', form: 'share', kind: 'submit', label, primary: true, disabled: busy,
      run: input => void confirm(input['share-password']) })
    else body.push({ id: 'confirm', kind: 'button', label, primary: true, disabled: busy, run: () => void confirm() })
  }
  body.push({ id: 'cancel', kind: 'button', label: t('mailboxTransfer.cancel'), disabled: busy, run: close })
  return <AdminContent {...frame} items={items} sheet={{ items: body, close,
    title: checked ? t('mailShare.title', { team, address: checked.address }) : launch }} />
}

export function GoogleTransfers({ source, ...frame }: MailProps) {
  const { t, rows, requests, error, busy, accept, decline } = useGmailRequests(source.id)
  const items = [...frame.items]
  if (requests.isSuccess && !rows.length) return <Transfer {...frame} source={source}
    onTransferred={() => void requests.refetch()} />
  for (const [i, row] of rows.entries()) {
    items.push({ id: 'transfer-' + i, kind: 'notice',
      label: t(row.incoming ? 'mailboxTransfer.incoming' : 'mailboxTransfer.waiting', { address: row.address }) })
    if (row.incoming) items.push({ id: 'accept-' + i, kind: 'button', disabled: busy,
      label: t('mailboxTransfer.accept'), run: () => accept(row.id) })
    items.push({ id: 'decline-' + i, kind: 'button', disabled: busy,
      label: t(row.incoming ? 'mailboxTransfer.decline' : 'mailboxTransfer.cancelRequest'), run: () => decline(row.id) })
  }
  if (error || requests.isError) items.push({ id: 'transfer-error', kind: 'notice', tone: 'danger',
    label: t('mailboxTransfer.failed') })
  return <AdminContent {...frame} items={items} />
}

export function Transfer({ source, onTransferred, ...frame }: MailProps & { onTransferred: () => void }) {
  const { t } = useTranslation('settingsConnections')
  const { state } = useAdminList()
  const [open, show] = useState(false)
  const [person, select] = useState('')
  const [search, filter] = useState('')
  const gmail = source.kind === 'gmail'
  const people = usePrivateMailboxRecipients(source.id, open, gmail)
  const transfer = useTransferPrivateMailbox()
  const items: AdminItem[] = [...frame.items, { id: 'transfer', kind: 'button',
    label: t('mailboxTransfer.open'), run: () => show(true) }]
  if (!open) return <AdminContent {...frame} items={items} />
  const close = () => {
    if (transfer.isPending) return
    show(false)
    filter('')
    select('')
    transfer.reset()
  }
  const body: AdminItem[] = [{ id: 'intro', kind: 'notice', label: t('mailboxTransfer.description') }]
  const loading = state(people, t('mailboxTransfer.rosterError'))
  const users = people.data?.users ?? []
  const selected = users.find(user => user.id === person)
  const name = selected?.displayName ?? selected?.email
  if (loading) body.push(...loading)
  else if (!users.length) body.push({ id: 'empty', kind: 'empty', label: t('mailboxTransfer.empty') })
  else {
    body.push({ id: 'filter', kind: 'field', form: 'search', label: t('mailboxTransfer.search'), value: search,
      run: input => { filter(input.filter!); select('') } })
    const options = users.filter(user => [user.displayName, user.email].some(value =>
      value?.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
    if (options.length) body.push({ id: 'to', kind: 'select', label: t('mailboxTransfer.to'), selected: person,
      choices: [{ id: '', label: t('mailboxTransfer.search'), run: () => select('') }, ...options.map(user => ({
        id: user.id, label: [user.displayName, user.email].filter(Boolean).join(' · '), run: () => select(user.id),
      }))] })
    else body.push({ id: 'empty', kind: 'empty', label: t('mailboxTransfer.empty') })
    if (selected && name) body.push({ id: 'warning', kind: 'notice', tone: 'warning',
      label: t(gmail ? 'mailboxTransfer.googleConsequence' : 'mailboxTransfer.consequence', { name }) })
    else if (person) body.push({ id: 'unavailable', kind: 'notice', tone: 'danger',
      label: t('mailboxTransfer.recipientUnavailable') })
    if (transfer.isError) body.push({ id: 'failed', kind: 'notice', tone: 'danger', label: t('mailboxTransfer.failed') })
    if (selected && name) body.push({ id: 'confirm', kind: 'button', primary: true, disabled: transfer.isPending,
      label: transfer.isPending ? t('mailboxTransfer.transferring') : t(gmail ? 'mailboxTransfer.request' : 'mailboxTransfer.transfer'),
      run: () => transfer.mutate({ connectionId: source.id, recipientUserId: selected.id, gmail }, {
        onError: () => void people.refetch(), onSuccess: () => { show(false); select(''); filter(''); onTransferred() },
      }) })
  }
  body.push({ id: 'cancel', kind: 'button', label: t('mailboxTransfer.cancel'), disabled: transfer.isPending, run: close })
  return <AdminContent {...frame} items={items} sheet={{ items: body, close,
    title: t('mailboxTransfer.title', { address: source.address }) }} />
}
