import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useSearchParams } from 'react-router-dom'
import type { TaskSetAction, TaskSetCreate, TaskSetItemRecord, TaskSetUpdate } from '@nessie/schemas'
import { usePagedList } from '../../../facades/pagination/usePagedList'
import { localInferenceKeys } from '../../../facades/local-inference/keys'
import { taskSetKeys } from '../../../facades/task-sets/keys'
import { useTaskSet, useTaskSetAction, useTaskSetProcessors, useUpdateTaskSet } from '../../../facades/task-sets/hooks'
import type { PageHeaderButtonAction } from '../../shared/ResponsivePageHeader'

export function useBatchJob(taskSetId: string) {
  const { t } = useTranslation('taskSets')
  const cache = useQueryClient()
  const query = useTaskSet(taskSetId)
  const processors = useTaskSetProcessors()
  const action = useTaskSetAction(taskSetId)
  const update = useUpdateTaskSet(taskSetId)
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const [adding, setAdding] = useState(false)
  const itemId = params.get('item') ?? undefined
  const rows = usePagedList<TaskSetItemRecord>({ preferenceKey: 'task-set-items',
    enabled: Boolean(query.data), path: `/api/v1/tasks/task-sets/${taskSetId}/items`,
    queryKey: taskSetKeys.items(taskSetId), scope: taskSetId,
  })
  const set = query.data
  // One detail poll owns progress. Item pages refresh only when that read changes.
  useEffect(() => {
    void cache.invalidateQueries({ queryKey: taskSetKeys.items(taskSetId) })
    if (itemId) void cache.invalidateQueries({ queryKey: taskSetKeys.item(taskSetId, itemId) })
  }, [cache, itemId, set?.completedItems, set?.currentItemId, set?.statusChangedAt, taskSetId])
  const selectItem = (id?: string) => setParams((current) => {
    const next = new URLSearchParams(current)
    if (id) next.set('item', id)
    else next.delete('item')
    return next
  }, { replace: true, state })
  const editable = Boolean(set && ['draft', 'ready', 'paused', 'blocked'].includes(set.status)
    && !set.currentItemId)
  // A finished job whose delivery is blocked keeps one field open: its receiver.
  const receiverOnly = set?.status === 'completed' && set.deliveryStatus === 'blocked'
  const actions: PageHeaderButtonAction[] = []
  const addAction = (value: TaskSetAction['action'], label: string, primary = false) => actions.push({
    id: value, label, primary, priority: primary ? 100 : 70, disabled: action.isPending,
    onSelect: () => action.mutate({ action: value }),
  })
  if (set?.status === 'draft' || set?.status === 'ready') addAction('start', t('detail.start'), true)
  if (set?.status === 'paused' || set?.status === 'blocked') addAction('resume', t('detail.resume'), true)
  if (set?.status === 'completed' && set.deliveryStatus === 'blocked') addAction('retry', t('detail.retryDelivery'), true)
  if (set && ['running', 'waiting', 'importing'].includes(set.status)) addAction('pause', t('detail.pause'))
  if (set && !['completed', 'cancelled'].includes(set.status)) addAction('cancel', t('detail.cancel'))
  if (set?.status === 'draft' && !set.source) actions.push({
    id: 'add-item', label: t('detail.addItem'), priority: 80, onSelect: () => setAdding(true),
  })
  actions.push({ id: 'refresh', label: t('detail.refresh'), priority: 30,
    onSelect: () => {
      void cache.invalidateQueries({ queryKey: taskSetKeys.all })
      void cache.invalidateQueries({ queryKey: localInferenceKeys.all })
    } })
  const processor = processors.data?.find((candidate) =>
    candidate.localInferenceBindingId && candidate.localInferenceBindingId === set?.processor.localInferenceBindingId,
  )
  const form = set && (editable || receiverOnly) ? {
    identity: set.id, receiverOnly, sourceLocked: set.totalItems > 0 || set.status !== 'draft',
    initial: {
      name: set.name, objective: set.objective, instructions: set.instructions,
      processor: set.processor, source: set.source, output: set.output, receiver: set.receiver,
      search: set.search, maxAttempts: set.maxAttempts, maxParallelRequests: set.maxParallelRequests,
    },
    saveAsItChanges: true,
    onSave: (input: TaskSetCreate) => {
      const changed = Object.fromEntries(Object.entries(input).filter(([key, value]) =>
        (!receiverOnly || key === 'receiver') && JSON.stringify(value) !== JSON.stringify(set[key as keyof typeof set]),
      )) as TaskSetUpdate
      return Object.keys(changed).length > 0 ? update.mutateAsync(changed) : Promise.resolve(set)
    },
  } : null
  return { t, query, action, adding, setAdding, itemId, rows, set, selectItem,
    editable, receiverOnly, actions, processor, form }
}
