import type { TaskSetItemRecord } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useTaskSetAction, useTaskSetItem } from '../../../facades/task-sets/hooks'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { taskSetPath } from '../../../navigation/task-sets'
import { taskSetDocumentPath, taskSetReason, taskSetTimestamp } from '../../../components/features/task-sets/presentation'
import { useTaskItemForm } from '../../../components/features/task-sets/useTaskItemForm'
import { AdminContent, useAdminList } from './AdminContent'

type Props = AdminPublisher & AdminScreen & { setId: string; close: () => void }

export function BatchItem({ itemId, editable, close, setId, ...screen }: Props & {
  itemId: string; editable: boolean
}) {
  const { t } = useTranslation('taskSets')
  const { state } = useAdminList()
  const open = useOpenRoute()
  const query = useTaskSetItem(setId, itemId)
  const action = useTaskSetAction(setId)
  const [editing, edit] = useState(false)
  const item = query.data
  const items: AdminItem[] = []
  const pending = state(query, t('item.loadError'))
  if (pending) items.push(...pending)
  else if (item?.id === itemId && item.taskSetId === setId) {
    if (editing && editable && ['pending', 'failed', 'blocked_dependency'].includes(item.status)) {
      return <ItemEditor {...screen} setId={setId} close={() => edit(false)} item={item} />
    }
    items.push({ id: 'status', kind: 'row', label: t(`statuses.${item.status}`),
      detail: t('item.updated', { date: taskSetTimestamp(item.statusChangedAt), count: item.attempts }) })
    if (item.sourceLocator) items.push({ id: 'source', kind: 'notice', label: item.sourceLocator })
    if (item.reason) items.push({ id: 'reason', kind: 'notice', tone: 'warning', label: taskSetReason(item.reason) })
    items.push({ id: 'prompt', kind: 'row', label: t('item.instructions'), detail: item.prompt })
    if (item.input != null) items.push({ id: 'input', kind: 'row', label: t('item.input'),
      detail: typeof item.input === 'string' ? item.input : JSON.stringify(item.input, null, 2) })
    item.dependencies.forEach((id, index) => items.push({ id: 'prerequisite-' + index, kind: 'row',
      label: t('item.openPrerequisite', { number: index + 1 }),
      run: () => void open(taskSetPath(setId) + '?item=' + encodeURIComponent(id)) }))
    if (item.result !== null) items.push({ id: 'result', kind: 'row', label: t('item.result'), detail: item.result })
    const output = item.outputPageId
    if (output) items.push({ id: 'output', kind: 'row', label: t('item.openResult'),
      run: () => void open(taskSetDocumentPath(output)) })
    if (editable && ['failed', 'blocked_dependency'].includes(item.status)) {
      for (const value of ['retry', 'skip'] as const) {
        items.push({ id: value, kind: 'button', primary: value === 'retry', label: t(`item.${value}`),
          disabled: action.isPending, run: () => action.mutate({ action: value, itemId }) })
      }
    }
    if (action.error) items.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(action.error, t('item.updateError')) })
    if (editable && ['pending', 'failed', 'blocked_dependency'].includes(item.status)) {
      items.push({ id: 'edit', kind: 'button', label: t('item.edit'), disabled: action.isPending, run: () => edit(true) })
    }
  } else items.push({ id: 'missing', kind: 'empty', label: t('item.loadError') })
  return <AdminContent {...screen} sheet={{ title: t('detail.itemDialog'), items, close }} />
}

export function ItemEditor({ item, close, setId, ...screen }: Props & { item?: TaskSetItemRecord }) {
  const { t: common } = useTranslation('common')
  const { state, footer } = useAdminList()
  const { t, draft, writes, failure, preceding, submit, jsonInvalid, change, create, promptError,
    updatePrompt } = useTaskItemForm({ setId, item, onSaved: close })
  const form = 'batch-item'
  const items: AdminItem[] = [
    { id: 'prompt', kind: 'area', form, value: draft.prompt, label: t('item.instructions'), required: true,
      limit: 32000, error: promptError, run: values => updatePrompt(values.prompt!) },
    { id: 'type', kind: 'select', label: t('item.inputType'), selected: draft.inputType,
      choices: ['text', 'json'].map(id => ({ id, label: t(`item.${id}`), run: () => change({ inputType: id }) })) },
    { id: 'input', kind: 'area', form, value: draft.inputText, label: t('item.inputData'),
      error: submit.fieldErrors.input ?? (jsonInvalid ? t('item.jsonInvalid') : undefined),
      run: values => change({ inputText: values.input! }, true) },
    { id: 'prerequisites', kind: 'row', label: t('item.addPrerequisite'), detail: t('item.dependencyHelp') },
  ]
  const loading = state(preceding.query, t('item.earlierError'), 'earlier-')
  if (loading) items.push(...loading)
  else {
    const options = preceding.items.filter(row => (!item || row.sequence < item.sequence)
      && !draft.dependencies.includes(row.id))
    options.forEach((row, index) => items.push({ id: 'add-' + index, kind: 'button',
      label: t('item.itemSequence', { sequence: row.sequence, content: row.sourceLocator ?? row.prompt.slice(0, 80) }),
      run: () => change({ dependencies: [...draft.dependencies, row.id] }) }))
    items.push(...footer(preceding))
  }
  if (submit.fieldErrors.dependencies) items.push({ id: 'invalid', kind: 'notice', tone: 'danger',
    label: submit.fieldErrors.dependencies })
  if (draft.dependencies.length) items.push({ id: 'selected', kind: 'row', label: t('item.selectedPrerequisites') })
  draft.dependencies.forEach((id, index) => {
    const title = preceding.items.find(row => row.id === id)?.prompt || t('item.itemId', { id: id.slice(0, 8) })
    items.push({ id: 'remove-' + index, kind: 'row', label: title,
      choices: [{ id: 'remove', label: t('item.remove'), danger: true,
        run: () => change({ dependencies: draft.dependencies.filter(row => row !== id) }) }] })
  })
  const error = failure ?? submit.formError
  if (error) items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: error })
  if (item) {
    if (writes.state === 'failed') items.push({ id: 'retry', kind: 'button', label: common('autosave.retry'),
      run: writes.retry })
    else if (writes.state === 'saved' || writes.state === 'saving') {
      items.push({ id: 'saved', kind: 'notice', label: common(`autosave.${writes.state}`) })
    }
  } else items.push({ id: 'create', kind: 'submit', form, primary: true, disabled: submit.isPending || jsonInvalid,
    label: t(submit.isPending ? 'item.adding' : 'item.add'),
    run: values => create({ ...draft, inputText: values.input!, prompt: values.prompt! }) })
  const dismiss = () => { if (item) writes.flush(); if (!submit.isPending) close() }
  items.push({ id: 'close', kind: 'button', label: common(item ? 'done' : 'cancel'),
    disabled: submit.isPending, run: dismiss })
  const title = t(item ? 'item.edit' : 'detail.addItemDialog')
  return <AdminContent {...screen} sheet={{ title, items, close: dismiss }} />
}
