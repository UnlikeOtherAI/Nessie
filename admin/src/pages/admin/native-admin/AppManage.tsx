import type { AppDetailRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { CONFIRM, useAppLock } from '../../../components/features/apps/AppLockControl'
import { useReviewCapabilities } from '../../../components/features/apps/AppManageTab'
import { useTransportForm } from '../../../components/features/apps/AppTransportControl'
import { appIsManagedDeepCrm } from '../../../components/features/apps/app-detail-view'
import { lockActionLabel } from '../../../components/features/apps/app-lock-presentation'
import { useCustomAppTransport } from '../../../facades/apps/transport-hooks'
import { mcpInstanceToolsPath } from '../../../facades/tools/mcp-instance-tool-filter'
import { appText } from '../../../i18n/apps'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

type Props = { frame: AccountFrame; app: AppDetailRecord }

export function AppManage({ app, frame, administers }: Props & { administers: boolean }) {
  const transport = useCustomAppTransport(app.id, app.canEditTransport)
  const { state } = useAdminList()
  const items = [...frame.items]
  const render = (rows: AdminItem[]) => {
    const content = { ...frame, items: [...items, ...rows] }
    if (!administers) return <AdminContent {...content} />
    return appIsManagedDeepCrm(app) ? <Lock frame={content} app={app} /> : <Review frame={content} app={app} />
  }
  if (!app.canEditTransport) return render([])
  items.push({ id: 'transport', kind: 'row', label: appText('manage.transportTitle'),
    detail: appText('manage.transportExplanation') })
  const pending = state(transport, appText('manage.transportLoadFailed'), 'transport-')
  if (pending || !transport.data) return render(pending ?? [])
  return <Transport key={app.id} appId={app.id} url={transport.data.url} current={transport.data.transport}
    render={render} />
}

function Transport({ appId, current, url, render }: {
  appId: string; current: 'http' | 'sse'; url: string; render: (items: AdminItem[]) => React.ReactElement
}) {
  const { t } = useTranslation('common')
  const { transport, change, error, autosave } = useTransportForm(appId, current)
  const items: AdminItem[] = [
    { id: 'address', kind: 'row', label: appText('manage.transportAddress'), detail: url },
    { id: 'method', kind: 'chips', label: appText('manage.transportLabel'), selected: transport, choices: [
      { id: 'http', label: appText('manage.transportHttp'), run: () => change('http') },
      { id: 'sse', label: appText('manage.transportSse'), run: () => change('sse') },
    ] },
  ]
  if (autosave.state === 'failed') items.push({ id: 'save-error', kind: 'notice',
    label: error || t('autosave.failed'), tone: 'danger' },
  { id: 'save-retry', kind: 'button', label: t('autosave.retry'), run: autosave.retry })
  else if (autosave.state !== 'idle') items.push({ id: 'saving', kind: 'notice',
    label: t(autosave.state === 'saving' ? 'autosave.saving' : 'autosave.saved') })
  return render(items)
}

function Review({ app, frame }: Props) {
  const open = useOpenRoute()
  const { state } = useAdminList()
  const { isOrganizationAdmin, registry, waiting, waitingInstanceIds, connectionNameById, error, setStatus,
    decide } = useReviewCapabilities({ app })
  const items = [...frame.items]
  if (!isOrganizationAdmin) return <AdminContent {...frame} />
  items.push({ id: 'review', kind: 'row', label: appText('manage.reviewCapabilities') })
  const pending = state(registry, appText('manage.checkFailed'), 'registry-')
  if (pending) items.push(...pending)
  else if (!waiting.length) items.push({ id: 'none', kind: 'notice', label: appText('manage.nothingWaiting') })
  else {
    items.push({ id: 'count', kind: 'notice',
      label: waiting.length === 1 ? appText('manage.oneWaiting') : appText('manage.manyWaiting', { count: waiting.length }) })
    for (const tool of waiting) items.push({ id: 'tool-' + tool.id, kind: 'row', label: tool.label,
      detail: tool.description ?? undefined,
      meta: app.connections.length > 1 && tool.mcpInstanceId ? connectionNameById.get(tool.mcpInstanceId) : undefined })
    if (error) items.push({ id: 'review-error', kind: 'notice', tone: 'danger', label: error })
    items.push({ id: 'approve', kind: 'button', label: appText('manage.approveAll'), disabled: setStatus.isPending,
      primary: true, run: () => decide('active') },
    { id: 'disable', kind: 'button', label: appText('manage.keepOff'), disabled: setStatus.isPending,
      run: () => decide('disabled') })
    for (const id of waitingInstanceIds) items.push({ id: 'inspect-' + id, kind: 'row',
      label: appText('manage.reviewOneByOne'), detail: waitingInstanceIds.length > 1 ? connectionNameById.get(id) : undefined,
      run: () => void open(mcpInstanceToolsPath(id)) })
  }
  return <Lock frame={{ ...frame, items }} app={app} />
}

function Lock({ app, frame }: Props) {
  const { setLocked, confirm, error, model, close, apply, press } = useAppLock({ app })
  const items = [...frame.items]
  items.push({ id: 'lock', kind: 'row', label: appText('manage.lock'),
    detail: [...model.lines, model.consequence, model.unavailable].filter(Boolean).join('\n') })
  const busy = setLocked.isPending
  for (const row of model.held) items.push({ id: 'held-' + row.scope, kind: 'row', label: row.label, detail: row.reason })
  for (const action of model.actions) items.push({ id: 'change-' + action.scope, kind: 'button', label: action.label,
    disabled: busy, run: () => press(action) })
  if (error) items.push({ id: 'lock-error', kind: 'notice', label: error, tone: 'danger' })
  if (!confirm.open || !model.actions.some(row => row.scope === confirm.scope && !row.locked)) {
    return <AdminContent {...frame} items={items} />
  }
  const { audience, body } = CONFIRM[confirm.scope]
  const cancel = () => { if (!busy) close() }
  return <AdminContent {...frame} items={items} sheet={{ close: cancel,
    title: appText('locks.confirm.title.' + confirm.scope, { name: app.displayName, audience }), items: [
      { id: 'message', kind: 'notice', label: body, tone: 'warning' },
      { id: 'apply', kind: 'button', primary: true, label: lockActionLabel(confirm.scope, false),
        disabled: busy, run: () => apply(confirm.scope, true) },
      { id: 'cancel', kind: 'button', label: appText('connect.cancel'), disabled: busy, run: cancel },
    ] }} />
}
