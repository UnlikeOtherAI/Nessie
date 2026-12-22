import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PROVIDER_LABEL, useBoardSourceConnections, useDeleteConnection,
  useStartConnection } from '../../../facades/board-sources/hooks'
import { useCommsConnections } from '../../../facades/connections/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { CommsConnectionSummary } from '../../../lib/api-client'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { useCommsAccount } from '../../../pages/settings/connections/CommsAccountSections'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { CalendarGrants, Permissions } from './ConnectionAccess'

type Props = AccountFrame & { connectionId: string }

export function Tickets({ connectionId, onGone, ...frame }: Props & { onGone: () => void }) {
  const { t } = useTranslation('settingsConnections')
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const query = useBoardSourceConnections()
  const start = useStartConnection()
  const remove = useDeleteConnection()
  const [confirm, show] = useState(false)
  const row = query.data?.find(entry => entry.id === connectionId && entry.isOwnedByViewer)
  const items = [...frame.items, ...state(query, t('accountPage.loadError'), 'tickets-') ?? []]
  if (!row || query.isError) return <AdminContent {...frame} items={items} />
  if (row.authMethod === 'oauth') items.push({ id: 'authorize', kind: 'button', label: t('projectTools.reconnect'),
    disabled: start.isPending, run: () => start.mutate({ provider: row.provider, reauthorizeConnectionId: row.id }) })
  if (start.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(start.error, t('projectTools.connectError')) })
  const close = () => { if (!remove.isPending) show(false) }
  const label = t('projectTools.remove')
  items.push({ id: 'remove', kind: 'button', label, danger: true, run: () => { remove.reset(); show(true) } })
  const body: AdminItem[] = [{ id: 'body', kind: 'notice', label: t('projectTools.removeBody') }]
  if (remove.isError) body.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(remove.error, t('projectTools.removeError')) })
  body.push({ id: 'confirm', kind: 'button', label, danger: true, disabled: remove.isPending,
    run: () => remove.mutate(row.id, { onSuccess: onGone }) },
  { id: 'cancel', kind: 'button', label: common('cancel'), disabled: remove.isPending, run: close })
  return <AdminContent {...frame} items={items} sheet={confirm ? {
    title: t('projectTools.removeTitle', { provider: PROVIDER_LABEL[row.provider] }), items: body, close,
  } : undefined} />
}

export function CommsConnection({ connectionId, permissions, ...frame }: Props & { permissions: boolean }) {
  const { t } = useTranslation('settingsConnections')
  const { state } = useAdminList()
  const connections = useCommsConnections()
  const row = connections.data?.connections.find(entry => entry.id === connectionId)
  const pending = state(connections, t('accountPage.loadError'), 'connection-')
  if (!row || pending) return <AdminContent {...frame} items={[...frame.items, ...pending ?? []]} />
  return <Connection {...frame} connection={row} permissions={permissions} />
}

function Connection({ connection, permissions, ...frame }: AccountFrame & {
  connection: CommsConnectionSummary; permissions: boolean
}) {
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const {
    t, navigate, detail, sendGrants, updateResources, resync, disconnect, deleteData, start, pendingAction,
    setPendingAction, error, isDisconnected, providerLabel, isGoogle, hasCatalog, gmailReadAvailable,
    calendarWriteAvailable, hasStandingGrant, signInAgain, keyValueItems,
  } = useCommsAccount(connection)
  const [panel, edit] = useState<'permissions' | 'grants' | undefined>(permissions ? 'permissions' : undefined)
  const items: AdminItem[] = [...frame.items, { id: 'data', kind: 'row', label: t('card.statusData'),
    detail: hasCatalog ? t('card.providerManaged', { provider: providerLabel })
      : connection.grantedScopes.join(', ') }]
  const section = useAccountSection({ ...frame, items })
  const dismiss = () => edit(undefined)
  const id = connection.id
  const provider = providerLabel
  for (const [index, entry] of keyValueItems.entries()) items.push({ id: 'history-' + index, kind: 'row',
    label: entry.label, detail: entry.value })
  if (connection.status !== 'active') items.push({ id: 'signin', kind: 'button', disabled: start.isPending,
    label: t('card.signInAgain', { provider }), run: () => void signInAgain() })
  else if (isGoogle && gmailReadAvailable) items.push({ id: 'mail', kind: 'row', label: t('card.openMail'),
    run: () => void navigate('/mail/gmail/' + encodeURIComponent(id)) })
  if (error || resync.isError || updateResources.isError) items.push({ id: 'failure', kind: 'notice', tone: 'danger',
    label: error ?? formErrorMessage(resync.error ?? updateResources.error, common('forms.actionFailed')) })
  items.push({ id: 'resync', kind: 'button', label: t(resync.isPending ? 'card.resyncing' : 'card.resync'),
    disabled: isDisconnected || resync.isPending, run: () => resync.mutate(id) })
  const capabilities = detail.data?.capabilities ?? []
  const canGrant = isGoogle && !!detail.data && (calendarWriteAvailable || hasStandingGrant)
  if (hasCatalog && capabilities.length) items.push({ id: 'permissions', kind: 'row',
    label: t('permissions.title'), detail: t('permissions.description'), run: () => edit('permissions') })
  if (canGrant) items.push({ id: 'grants', kind: 'row', label: t('send.acting'), run: () => edit('grants') })
  const pending = state(detail, t('card.resourcesError'), 'resources-')
  items.push({ id: 'resources', kind: 'row', label: t('card.includedResources') })
  if (pending) items.push(...pending)
  else if (!detail.data?.resources.length) items.push({ id: 'empty', kind: 'empty', label: t('card.resourcesEmpty') })
  else for (const resource of detail.data.resources) items.push({ id: 'resource-' + resource.id, kind: 'switchRow',
    label: resource.name ?? resource.externalId, checked: resource.syncEnabled,
    detail: [resource.resourceType, resource.visibility].filter(Boolean).join(' · '),
    run: updateResources.isPending || !resource.userHasAccess ? undefined : () => updateResources.mutate({
      id, resources: [{ resourceId: resource.id, syncEnabled: !resource.syncEnabled }],
    }) })
  items.push({ id: 'disconnect', kind: 'button', danger: true, label: t('card.disconnect'), disabled: isDisconnected,
    run: () => { disconnect.reset(); setPendingAction('disconnect') } },
  { id: 'delete', kind: 'button', danger: true, label: t('card.deleteImported'),
    run: () => { deleteData.reset(); setPendingAction('delete') } })
  if (panel === 'permissions' && hasCatalog && capabilities.length && !detail.isError) {
    return <Permissions {...section(t('permissions.title'), dismiss)} connection={connection} capabilities={capabilities} />
  }
  if (panel === 'grants' && canGrant && !detail.isError) return <CalendarGrants {...section(t('send.acting'), dismiss)}
    grants={sendGrants.data?.grants ?? []}
    canAdd={calendarWriteAvailable && sendGrants.isSuccess} connection={connection} />
  let sheet: AdminSheet | undefined
  if (pendingAction) {
    const unlink = pendingAction === 'disconnect'
    const mutation = unlink ? disconnect : deleteData
    const close = () => { if (!mutation.isPending) setPendingAction(null) }
    const body: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning', label: unlink
      ? t('card.disconnectBody', { provider }) + ' ' + t('card.disconnectPreservesImported') : t('card.deleteBody') }]
    if (mutation.isError) body.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(mutation.error, common('forms.actionFailed')) })
    body.push({ id: 'confirm', kind: 'button', danger: true, disabled: mutation.isPending,
      label: t(unlink ? 'card.disconnect' : 'card.deleteImported'),
      run: () => mutation.mutate(id, { onSuccess: () => setPendingAction(null) }) },
    { id: 'cancel', kind: 'button', label: common('cancel'), disabled: mutation.isPending, run: close })
    sheet = { items: body, close, title: unlink ? t('card.disconnectTitle', { provider }) : t('card.deleteTitle') }
  }
  return <AdminContent {...frame} items={items} sheet={sheet} />
}
