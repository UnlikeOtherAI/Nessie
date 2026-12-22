import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useCloudBrowserConnections, useDisconnectCloudBrowser, useRefreshCloudBrowserConnections,
} from '../../../facades/browser-cloud/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { isAppStoreApp } from '../../../lib/app-store-app'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { AdminContent, useAdminList } from './AdminContent'

export default function CloudBrowsers({ publish }: AdminPublisher) {
  const { t } = useTranslation('browserCloud')
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const connections = useCloudBrowserConnections()
  const refresh = useRefreshCloudBrowserConnections()
  const disconnect = useDisconnectCloudBrowser()
  const [edit, select] = useState<'connect' | 'disconnect'>()
  const [notice, report] = useState('')
  const title = t('platform.title')
  const items: AdminItem[] = [{ id: 'help', kind: 'notice', label: t('platform.operatorHelp') }]
  const progress = state(connections, t('cloud.accountsLoadFailed'))
  if (progress) return <AdminContent title={title} items={[...items, ...progress]} publish={publish} />

  const current = connections.data?.connections.find(row => row.scope === 'platform')
  const connected = current?.status === 'active'
  const connect = t(connected ? 'connection.replace' : current ? 'connection.reconnect' : 'connection.connect')
  const status = t(connected ? 'cloud.connected'
    : current?.status === 'needs_attention' ? 'cloud.needsAttention' : 'cloud.disconnected')
  const close = () => { if (!disconnect.isPending) select(undefined) }
  if (notice) items.push({ id: 'saved', kind: 'notice', tone: 'success', label: notice })
  items.push({ id: 'status', kind: 'row', label: status, detail: current ? t('platform.usageStatus', {
    running: current.liveSessions, pending: current.pendingBillingSessions, review: current.reconciliationSessions,
  }) : undefined })
  const url = connections.data?.billingAdministrationUrl
  if (!isAppStoreApp() && url) items.push({ id: 'billing', kind: 'row',
    label: t('platform.manageTariff'), detail: t('platform.billingHelp'),
    run: () => window.open(url, '_blank', 'noopener,noreferrer') })
  items.push({ id: 'connect', kind: 'button', label: connect, primary: true,
    run: () => { report(''); select('connect') } })
  if (current && current.status !== 'disabled') items.push({
    id: 'disconnect', kind: 'button', label: t('cloud.disconnect'), danger: true,
    run: () => { report(''); disconnect.reset(); select('disconnect') },
  })

  let sheet: AdminSheet | undefined
  if (edit === 'connect') {
    // Native owns both inputs and calls the fixed endpoint. Only a completion signal can reach this controller.
    sheet = { title: connect, close, items: [
      { id: 'intro', kind: 'notice', label: t('platform.keyHelp') },
      { id: 'browser', kind: 'browserSetup', label: t('connection.apiKey'),
        detail: [t('connection.storedKeyHelp'), t('platform.verifyHelp')].join('\n'),
        placeholder: t(connected ? 'connection.replaceKeyPlaceholder'
          : current ? 'connection.reconnectPlaceholder' : 'connection.keyPrefix'),
        projectLabel: t('platform.projectId'), project: current?.projectId ?? '', requiredMessage: common('required'),
        submit: connect, progress: t('connection.verify'), error: t('connection.keyFailed'),
        run: () => {
          select(undefined)
          report(t(connected ? 'connection.keyReplaced' : current ? 'connection.reconnected' : 'connection.connected'))
          refresh()
        } },
      { id: 'cancel', kind: 'button', label: common('cancel'), run: close },
    ] }
  } else if (edit === 'disconnect' && current && current.status !== 'disabled') {
    const body: AdminItem[] = [
      { id: 'warning', kind: 'notice', tone: 'warning', label: t('platform.disconnectWarning') },
    ]
    if (disconnect.isError) body.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(disconnect.error, t('cloud.disconnectFailed')) })
    body.push({ id: 'confirm', kind: 'button', danger: true, disabled: disconnect.isPending,
      label: t('cloud.disconnect'), run: () => disconnect.mutate(current.id, { onSuccess: close }) },
    { id: 'cancel', kind: 'button', label: common('cancel'), run: close, disabled: disconnect.isPending })
    sheet = { title: t('cloud.disconnectTitle'), items: body, close }
  }
  return <AdminContent title={title} items={items} sheet={sheet} publish={publish} />
}
