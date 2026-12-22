import { connectorAccountSlug, type AppConnectionSummaryRecord, type AppDetailRecord } from '@nessie/schemas'
import { refreshFailureCopy, useAppAccounts } from '../../../components/features/apps/AppConnectionsList'
import {
  connectionConnectedLabel, connectionRecoveryActions, connectionStatusPill,
} from '../../../components/features/apps/app-connection-presentation'
import { appCanBeRemoved } from '../../../components/features/apps/app-detail-view'
import { appText } from '../../../i18n/apps'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { useAppDetail } from '../../AppDetailPage'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { EditAudience, Mandatory } from './AppAudience'

type Props = { app: AppDetailRecord; frame: AccountFrame; model: ReturnType<typeof useAppDetail> }

export function AppAccounts({ frame, app, model }: Props) {
  const { now, disconnect, toolset, refreshCapabilities, editingAudience, setEditingAudience, disconnecting,
    setDisconnecting, refreshFeedback, closeDisconnect, refreshAccount } = useAppAccounts()
  const items = [...frame.items]
  const canEdit = (row: AppConnectionSummaryRecord) => row.canDisconnect && !app.managedByIntegration
    && row.scopeType !== 'system' && row.scopeType !== 'organization'
  for (const row of app.connections) {
    const { id, status } = row
    const pill = connectionStatusPill(status)
    const actions = connectionRecoveryActions(row)
    items.push({ id, kind: 'row', label: row.displayName, meta: pill.label, detail: [
      pill.sentence, connectionConnectedLabel(row, now), status === 'disabled' && appText('detail.switchedOffHelp'),
    ].filter(Boolean).join('\n') })
    if (row.errorMessage) items.push({ id: id + '-error', kind: 'notice', tone: 'danger', label: row.errorMessage })
    if (row.fullToolset !== undefined && row.canRefreshCapabilities && connectorAccountSlug(app.id)) {
      items.push({ id: id + '-tools', kind: 'switchRow', label: appText('nativeTools.tools'), checked: row.fullToolset,
        detail: appText(row.fullToolset ? 'nativeTools.full' : 'nativeTools.basic'),
        run: toolset.isPending ? undefined : () => toolset.mutate({ id, full: !row.fullToolset }) })
      if (toolset.isError && toolset.variables?.id === id) items.push({ id: id + '-tools-error', kind: 'notice',
        label: appText('nativeTools.failed'), tone: 'danger' })
    }
    if (actions.includes('reconnect')) items.push({ id: id + '-reconnect', kind: 'button',
      label: appText(status === 'connecting' ? 'app.finishSetup' : 'app.reconnect'), run: () => model.setReconnecting(row) })
    if (actions.includes('refresh_capabilities')) items.push({ id: id + '-refresh', kind: 'button',
      label: appText(refreshCapabilities.isPending ? 'detail.refreshing' : 'detail.refreshCapabilities'),
      disabled: refreshCapabilities.isPending, run: () => refreshAccount(row) })
    if (refreshFeedback?.connectionId === id) {
      const label = refreshFeedback.kind === 'updated'
        ? appText('detail.capabilitiesUpdated', { count: refreshFeedback.toolCount })
        : refreshFeedback.kind === 'unhealthy' ? refreshFailureCopy(refreshFeedback.status) : appText('detail.refreshFailed')
      if (label) items.push({ id: id + '-result', kind: 'notice', label,
        tone: refreshFeedback.kind === 'updated' ? 'success' : 'danger' })
    }
    if (canEdit(row)) items.push({ id: id + '-audience', kind: 'button', label: appText('audience.edit'),
      run: () => setEditingAudience(row) })
    if (row.canDisconnect) items.push({ id: id + '-disconnect', kind: 'button', label: appText('detail.disconnect'),
      danger: true, run: () => { disconnect.reset(); setDisconnecting(row) } })
  }

  const render = (rules: AdminItem[]) => {
    const content = { ...frame, items: [...items, ...rules] }
    if (app.availableForNewConnections) content.items.push({ id: 'another', kind: 'button',
      label: appText('detail.connectAnother'), run: () => model.setConnectScope('user') })
    const all = appCanBeRemoved(app)
    if (all) content.items.push({ id: 'remove-all', kind: 'button', danger: true, label: appText('detail.removeAllAccounts'),
      run: () => { model.setRemoveError(null); model.setRemoveOpen(true) } })
    const edit = app.connections.find(row => row.id === editingAudience?.id && canEdit(row))
    if (edit) return <EditAudience key={edit.id} connection={edit} frame={content}
      close={() => setEditingAudience(null)} />
    const one = app.connections.find(row => row.id === disconnecting?.id && row.canDisconnect)
    if (!one && !(model.removeOpen && all)) return <AdminContent {...content} />
    const busy = one ? disconnect.isPending : model.removeApp.isPending
    const close = one ? closeDisconnect : model.closeRemove
    const body: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning',
      label: appText(one ? 'detail.disconnectBody' : 'detail.removeBody') }]
    const error = one ? disconnect.isError && appText('detail.disconnectError') : model.removeError
    if (error) body.push({ id: 'error', kind: 'notice', label: error, tone: 'danger' })
    body.push({ id: 'confirm', kind: 'button', danger: true, disabled: busy, primary: true,
      label: appText(one ? (busy ? 'detail.disconnecting' : 'detail.disconnect')
        : (busy ? 'detail.removing' : 'detail.removeAllAccounts')),
      run: one ? () => disconnect.mutate(one.id, { onSuccess: () => setDisconnecting(null) }) : model.remove },
    { id: 'cancel', kind: 'button', label: appText('connect.cancel'), disabled: busy, run: close })
    return <AdminContent {...content} sheet={{ close, items: body,
      title: appText(one ? 'detail.disconnectTitle' : 'detail.removeTitle', { name: one?.displayName ?? app.displayName }) }} />
  }
  return app.availableForNewConnections && !app.managedByIntegration && app.nessieApp !== 'builtin'
    ? <Mandatory appId={app.id} render={render} /> : render([])
}
