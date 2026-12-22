import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { taskSetDocumentPath, taskSetProgress, taskSetReason, taskSetTimestamp } from '../../../components/features/task-sets/presentation'
import { useBatchJob } from '../../../components/features/task-sets/useBatchJob'
import { AdminContent, useAdminList } from './AdminContent'
import { BatchForm } from './BatchForm'
import { BatchItem, ItemEditor } from './BatchItem'
import { LocalModels } from './LocalModels'

export default function Batch({ publish }: AdminPublisher) {
  const setId = useLocation().pathname.split('/').at(-1)!
  const { t, query, set, actions, action, adding, setAdding, itemId, rows, selectItem,
    editable, processor, form } = useBatchJob(setId)
  const { state, footer } = useAdminList()
  const open = useOpenRoute()
  const [editing, edit] = useState(false)
  const loading = state(query, t('detail.loadError'))
  if (loading || !set || set.id !== setId) return <AdminContent publish={publish} title={t('detail.fallbackTitle')}
    items={loading ?? [{ id: 'missing', kind: 'empty', label: t('detail.loadError') }]} />
  const items: AdminItem[] = [{ id: 'progress', kind: 'row', label: taskSetProgress(set), meta: t(`statuses.${set.status}`),
    detail: [set.objective, set.status === 'paused' && set.currentItemId && t('detail.waitingStop'),
      t('detail.updated', { date: taskSetTimestamp(set.statusChangedAt) }),
      !!set.skippedItems && t('detail.skipped', { count: set.skippedItems })].filter(Boolean).join('\n') }]
  if (set.reason) items.push({ id: 'reason', kind: 'notice', tone: 'warning', label: taskSetReason(set.reason) })
  if (action.error) items.push({ id: 'action-error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(action.error, t('detail.taskSetUpdateError')) })
  for (const button of actions) items.push({ id: button.id, kind: 'button', label: button.label,
    primary: button.primary, disabled: button.disabled, danger: button.id === 'cancel', run: button.onSelect })
  if (set.currentItemId) items.push({ id: 'current', kind: 'button', label: t('detail.openCurrent'),
    run: () => selectItem(set.currentItemId ?? undefined) })
  const link = (id: string, label: string, path: string) =>
    items.push({ id, kind: 'row', label, run: () => void open(path) })
  if (set.source) link('input', t('detail.openInput'), taskSetDocumentPath(set.source.pageId))
  if (set.outputPageId) link('output', t('detail.openOutput'), taskSetDocumentPath(set.outputPageId))
  if (set.receiver) {
    link('receiver', t('detail.openReceiver'), '/channels/' + set.receiver.channelId)
    items.push({ id: 'delivery', kind: 'notice',
      label: t('detail.receiverDelivery', { status: t(`detail.deliveryStatuses.${set.deliveryStatus}`) }) })
  }
  items.push({ id: 'processor', kind: 'row', label: t('detail.processor', { model: set.processor.model }),
    detail: t('detail.order') })
  if (form) items.push({ id: 'edit', kind: 'row', label: t('detail.edit'), run: () => edit(true) })
  else items.push({ id: 'configuration', kind: 'row', label: t('detail.configuration'),
    detail: set.instructions || t('detail.noInstructions') })
  items.push({ id: 'items', kind: 'row', label: t('detail.items') })
  const pending = state(rows.query, t('detail.itemsError'), 'items-')
  if (pending) items.push(...pending)
  else {
    if (!rows.items.length) items.push({ id: 'empty', kind: 'empty', label: t('detail.emptyItems') })
    rows.items.forEach((item, index) => items.push({ id: 'item-' + index, kind: 'row', meta: t(`statuses.${item.status}`),
      label: item.sequence + ' · ' + (item.prompt || item.sourceLocator || t('detail.sourceRecord')),
      detail: [item.sourceLocator, taskSetTimestamp(item.statusChangedAt)].filter(Boolean).join(' · '),
      run: () => selectItem(item.id) }))
    items.push(...footer(rows))
  }
  const frame = { publish, title: set.name, items }
  if (itemId) return <BatchItem {...frame} key={itemId} setId={setId} itemId={itemId}
    editable={editable} close={() => selectItem()} />
  if (adding && set.status === 'draft' && !set.source) return <ItemEditor {...frame}
    setId={setId} close={() => setAdding(false)} />
  if (form && editing) return <BatchForm {...frame} form={form} close={() => edit(false)} />
  if (processor?.localInferenceHostId) return <LocalModels {...frame}
    hostId={processor.localInferenceHostId} empty={t('detail.processorUnavailable')} />
  return <AdminContent {...frame} />
}
