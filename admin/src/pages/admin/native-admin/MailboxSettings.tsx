import type { EditableMailboxConnection } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useDisconnectMailbox, useEditableMailbox, useMailboxConnections, useTestMailboxConnection, useUpdateMailbox,
} from '../../../facades/mailbox-connections/hooks'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import {
  mailboxEditChanges, mailboxEditFailureMessage, mailboxEditLockNote, mailboxEditNeedsPassword,
  mailboxEditProblem, mailboxEditValues, type MailboxEditValues,
} from '../../../components/features/mailbox-connections/mailbox-edit'
import { mailboxConnectionDiagnosis } from '../../../components/features/mailbox-connections/mailbox-onboarding'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { Transfer } from './AccountSharing'
import { AdminContent, useAdminList } from './AdminContent'

type Props = AccountFrame & { connectionId: string; canManage: boolean; onGone: () => void }

export function MailboxSettings({ connectionId, canManage, onGone, ...frame }: Props) {
  const { t: accountsT } = useTranslation('settingsConnections')
  const { t: setup } = useTranslation('mailConnections')
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const connections = useMailboxConnections()
  const open = useOpenRoute()
  const test = useTestMailboxConnection()
  const disconnect = useDisconnectMailbox()
  const [panel, show] = useState<'edit' | 'disconnect'>()
  const items = [...frame.items]
  const section = useAccountSection({ ...frame, items })
  const row = connections.data?.connections.find(entry => entry.id === connectionId)
  const pending = state(connections, accountsT('accountPage.loadError'), 'mailbox-')
  if (pending || !row) return <AdminContent {...frame} items={[...items, ...pending ?? []]} />
  items.push({ id: 'status', kind: 'notice', label: accountsT('mailboxAccountControls.live', { address: row.address }) })
  if (row.status === 'active') items.push({ id: 'mail', kind: 'row', label: accountsT('mailboxAccountControls.openMail'),
    run: () => void open('/mail/mailbox/' + encodeURIComponent(connectionId)) })
  if (!canManage) return <AdminContent {...frame} items={items} />
  items.push({ id: 'edit', kind: 'button', label: setup('edit.button'), run: () => show('edit') },
    { id: 'test', kind: 'button', label: accountsT(test.isPending ? 'mailboxAccountControls.testing' : 'mailboxAccountControls.test'),
      disabled: test.isPending, run: () => test.mutate(connectionId) })
  if (test.isError) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: accountsT('mailboxAccountControls.testFailed') })
  if (test.data) items.push({ id: 'tested', kind: 'notice', label: test.data.detail })
  const label = accountsT('mailboxAccountControls.disconnect')
  items.push({ id: 'disconnect', kind: 'button', label, danger: true, run: () => { disconnect.reset(); show('disconnect') } })
  const close = () => { if (!disconnect.isPending) show(undefined) }
  if (panel === 'edit') return <Editor {...section(setup('edit.title'), close)} connectionId={connectionId} close={close} />
  if (panel === 'disconnect') {
    const controls: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning',
      label: accountsT(row.scope === 'team' ? 'mailboxAccountControls.teamDisconnect' : 'mailboxAccountControls.userDisconnect') }]
    if (disconnect.isError) controls.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: accountsT('mailboxAccountControls.disconnectFailed') })
    controls.push({ id: 'confirm', kind: 'button', danger: true, label, disabled: disconnect.isPending,
      run: () => disconnect.mutate(connectionId, { onSuccess: onGone }) },
    { id: 'cancel', kind: 'button', label: common('cancel'), disabled: disconnect.isPending, run: close })
    return <AdminContent {...frame} items={items} sheet={{ close, items: controls,
      title: accountsT('mailboxAccountControls.disconnectTitle', { name: row.label }) }} />
  }
  if (row.scope === 'user') return <Transfer {...frame} items={items} onTransferred={onGone}
    source={{ id: row.id, kind: 'mailbox', address: row.address }} />
  return <AdminContent {...frame} items={items} />
}

function Editor({ connectionId, close, ...frame }: AccountFrame & { connectionId: string; close: () => void }) {
  const query = useEditableMailbox(connectionId)
  const { t } = useTranslation('mailConnections')
  const { state } = useAdminList()
  const pending = state(query, t('edit.loadFailed'))
  if (!query.data || !query.isFetchedAfterMount || pending) return <AdminContent {...frame}
    items={pending ?? [{ id: 'loading', kind: 'loading' }]} />
  return <EditForm {...frame} initial={query.data} close={close} />
}

function EditForm({ initial, close, ...frame }: AccountFrame & {
  initial: EditableMailboxConnection; close: () => void
}) {
  const { t } = useTranslation('mailConnections')
  const { t: common } = useTranslation('common')
  const update = useUpdateMailbox()
  const [connection] = useState(initial)
  const [values, set] = useState(() => mailboxEditValues(connection))
  const [failure, fail] = useState<string>()
  const note = mailboxEditLockNote(connection, t)
  const items: AdminItem[] = [{ id: 'address', kind: 'row', label: connection.address, detail: t('edit.help') }]
  if (note) items.push({ id: 'locked', kind: 'notice', label: note })
  const form = 'edit'
  items.push({ id: 'label', kind: 'field', label: t('setup.nameConnection'), form, value: values.label })
  items.push(...mailServers(form, t, values, (key, value) => set({ ...values, [key]: value }),
    !connection.canChangeServers, false))
  items.push({ id: 'username', kind: 'field', form, label: t('setup.username'), value: values.username,
    disabled: !connection.canChangeUsername },
  { id: 'password', kind: 'secret', form, label: t('setup.password'), placeholder: t('edit.passwordKeep'),
    detail: t('edit.encryptedOnly') })
  if (failure) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: failure })
  items.push({ id: 'save', form, kind: 'submit', primary: true, disabled: update.isPending,
    label: common(update.isPending ? 'saving' : 'save'), run: input => {
      const next: MailboxEditValues = { ...values, username: input.username!, label: input.label!,
        password: input.password!,
        imapHost: input.imapHost!, imapPort: input.imapPort!, smtpHost: input.smtpHost!, smtpPort: input.smtpPort! }
      const problem = mailboxEditProblem(connection, next)
      if (problem) return fail(t(problem === 'port' ? 'edit.invalidPort' : 'edit.serverRequired'))
      const changes = mailboxEditChanges(connection, next)
      if (!Object.keys(changes).length) return close()
      if (mailboxEditNeedsPassword(changes)) return fail(t('edit.passwordForServer'))
      fail(undefined)
      update.mutate({ connectionId: connection.id, ...changes }, { onSuccess: close, onError: cause =>
        fail(mailboxEditFailureMessage(cause, mailboxConnectionDiagnosis(cause), connection, t)) })
    } })
  return <AdminContent {...frame} items={items} />
}

export function mailServers(form: string, t: (key: string) => string, values: MailboxEditValues,
  set: (key: 'imapSecurity' | 'smtpSecurity', value: MailboxEditValues['imapSecurity']) => void,
  disabled: boolean, automatic: boolean) {
  const items: AdminItem[] = []
  for (const protocol of ['imap', 'smtp'] as const) {
    const host = `${protocol}Host` as const
    const port = `${protocol}Port` as const
    const security = `${protocol}Security` as const
    const leg = t(protocol === 'imap' ? 'setup.incoming' : 'setup.outgoing')
    items.push({ id: host, form, kind: 'field', label: leg + ' · ' + t('setup.mailServer'), disabled, value: values[host] },
      { id: port, form, kind: 'field', label: leg + ' · ' + t('setup.port'), value: values[port], disabled })
    const label = leg + ' · ' + t('setup.security')
    if (disabled) items.push({ id: security, kind: 'row', label, detail: values[security].toUpperCase() })
    else items.push({ id: security, kind: 'select', selected: values[security], label,
      choices: [
        ...(automatic ? [{ id: '', label: t('setup.automatic'), run: () => set(security, '') }] : []),
        ...(['tls', 'starttls'] as const).map(id => ({ id, label: id.toUpperCase(), run: () => set(security, id) })),
      ] })
  }
  return items
}
