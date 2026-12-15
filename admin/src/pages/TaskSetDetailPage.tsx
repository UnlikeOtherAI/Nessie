import { useOpenRoute } from '../navigation/useOpenRoute'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import type { TaskSetAction, TaskSetCreate, TaskSetItemRecord, TaskSetUpdate } from '@nessie/schemas'
import { usePagedList } from '../facades/pagination/usePagedList'
import { localInferenceKeys } from '../facades/local-inference/keys'
import { taskSetKeys } from '../facades/task-sets/keys'
import { useTaskSet, useTaskSetAction, useTaskSetProcessors, useUpdateTaskSet } from '../facades/task-sets/hooks'
import { formErrorMessage } from '../facades/forms/form-errors'
import { BATCH_JOBS_PATH } from '../navigation/task-sets'
import { PageBody, PageFooter, Section } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { QueryState } from '../components/shared/QueryState'
import { DataTable } from '../components/shared/DataTable'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { Dialog } from '../components/shared/Dialog'
import { FormError } from '../components/shared/FormActions'
import { TaskSetForm } from '../components/features/task-sets/TaskSetForm'
import { TaskSetItemEditor } from '../components/features/task-sets/TaskSetItemEditor'
import { TaskSetItemDetail } from '../components/features/task-sets/TaskSetItemDetail'
import { LocalInferenceHostStatus } from '../components/features/local-inference/LocalInferenceHostStatus'
import {
  TaskSetStatus, taskSetDocumentPath, taskSetProgress, taskSetTimestamp, taskSetReason,
} from '../components/features/task-sets/presentation'

export const TaskSetDetailPage = () => {
  const { t } = useTranslation('taskSets')
  const { taskSetId = '' } = useParams<{ taskSetId: string }>()
  const navigate = useOpenRoute()
  const cache = useQueryClient()
  const query = useTaskSet(taskSetId)
  const processors = useTaskSetProcessors()
  const action = useTaskSetAction(taskSetId)
  const update = useUpdateTaskSet(taskSetId)
  const [params, setParams] = useSearchParams()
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
  }, { replace: true })
  const editable = Boolean(set && ['draft', 'ready', 'paused', 'blocked'].includes(set.status)
    && !set.currentItemId)
  const actions: PageHeaderAction[] = []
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
  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader actions={actions} backLabel={t('detail.back')} onBack={() => navigate(BATCH_JOBS_PATH)}
        title={set?.name ?? t('detail.fallbackTitle')} />
      <PageBody className="grid gap-6">
        <QueryState loadingVariant="detail" errorLabel={t('detail.loadError')} loadingLabel={t('detail.loading')} query={query}>
          {() => set ? <>
            <Section title={<span className="flex flex-wrap items-center gap-3"><TaskSetStatus status={set.status} />{taskSetProgress(set)}</span>}>
              <div className="grid gap-3 text-sm">
                <p>{set.objective}</p>
                {set.status === 'paused' && set.currentItemId ? <p className="text-[color:var(--tx2)]">
                  {t('detail.waitingStop')}
                </p> : null}
                <p className="text-[color:var(--tx3)]">{t('detail.updated', { date: taskSetTimestamp(set.statusChangedAt) })}
                  {set.skippedItems ? ` · ${t('detail.skipped', { count: set.skippedItems })}` : ''}</p>
                {set.reason ? <FormError>{taskSetReason(set.reason)}</FormError> : null}
                <FormError>{action.error ? formErrorMessage(action.error, t('detail.taskSetUpdateError')) : null}</FormError>
                {set.currentItemId ? <button className="admin-button admin-button-secondary justify-self-start"
                  onClick={() => selectItem(set.currentItemId ?? undefined)} type="button">{t('detail.openCurrent')}</button> : null}
                <div className="flex flex-wrap gap-4">
                  {set.source ? <Link className="text-[color:var(--accent)] underline" to={taskSetDocumentPath(set.source.pageId)}>{t('detail.openInput')}</Link> : null}
                  {set.outputPageId ? <Link className="text-[color:var(--accent)] underline" to={taskSetDocumentPath(set.outputPageId)}>{t('detail.openOutput')}</Link> : null}
                  {set.receiver ? <Link className="text-[color:var(--accent)] underline" to={`/channels/${set.receiver.channelId}`}>{t('detail.openReceiver')}</Link> : null}
                </div>
                {set.receiver ? <p className="text-[color:var(--tx2)]">{t('detail.receiverDelivery', { status: t(`detail.deliveryStatuses.${set.deliveryStatus}`) })}</p> : null}
              </div>
            </Section>
            <Section title={t('detail.processor', { model: set.processor.model })}>
              <p className="text-sm text-[color:var(--tx2)]">{t('detail.order')}</p>
              {processor?.localInferenceHostId ? <LocalInferenceHostStatus
                empty={t('detail.processorUnavailable')}
                hostId={processor.localInferenceHostId} /> : null}
            </Section>
            <Section title={t('detail.items')}>
              <QueryState errorLabel={t('detail.itemsError')} loadingLabel={t('detail.itemsLoading')} query={rows.query}>
                {() => <>
                  <DataTable columns={[
                    { key: 'sequence', header: t('detail.item'), render: (item) => item.sequence },
                    { key: 'prompt', header: t('detail.work'), render: (item) => <div className="max-w-md">
                      <p className="truncate">{item.prompt || item.sourceLocator || t('detail.sourceRecord')}</p>
                      {item.sourceLocator ? <p className="text-xs text-[color:var(--tx3)]">{item.sourceLocator}</p> : null}
                    </div> },
                    { key: 'status', header: t('detail.status'), render: (item) => <TaskSetStatus status={item.status} /> },
                    { key: 'updated', header: t('detail.updatedHeader'), render: (item) => taskSetTimestamp(item.statusChangedAt) },
                  ]} empty={t('detail.emptyItems')} expandable={false} label={t('detail.tableLabel')}
                    onRowClick={(item) => selectItem(item.id)} rowActionLabel={(item) => t('detail.openItem', { sequence: item.sequence })}
                    rowKey={(item) => item.id} rows={rows.items} />

                </>}
              </QueryState>
            </Section>
            <details>
              <summary className="cursor-pointer font-semibold">{editable ? t('detail.edit') : t('detail.configuration')}</summary>
              <div className="pt-5">
                {editable ? <TaskSetForm identity={set.id} sourceLocked={set.totalItems > 0 || set.status !== 'draft'} initial={{
                  name: set.name, objective: set.objective, instructions: set.instructions,
                  processor: set.processor, source: set.source, output: set.output, receiver: set.receiver,
                  search: set.search, maxAttempts: set.maxAttempts, maxParallelRequests: set.maxParallelRequests,
                } satisfies TaskSetCreate} onSave={(input) => {
                  // Only what differs from the job as stored is sent; nothing that differs, nothing is sent.
                  const changed = Object.fromEntries(Object.entries(input).filter(([key, value]) =>
                    JSON.stringify(value) !== JSON.stringify(set[key as keyof typeof set]),
                  )) as TaskSetUpdate
                  return Object.keys(changed).length > 0 ? update.mutateAsync(changed) : Promise.resolve(set)
                }} saveAsItChanges />
                  : <p className="whitespace-pre-wrap text-sm">{set.instructions || t('detail.noInstructions')}</p>}
              </div>
            </details>
          </> : null}
        </QueryState>
      </PageBody>
      <PageFooter><PaginationFooter {...rows} /></PageFooter>
      <Dialog onClose={() => setAdding(false)} open={adding} size="lg" title={t('detail.addItemDialog')}>
        <TaskSetItemEditor onSaved={() => setAdding(false)} setId={taskSetId} />
      </Dialog>
      <Dialog onClose={() => selectItem()} open={Boolean(itemId)} size="lg" title={t('detail.itemDialog')}>
        {itemId ? <TaskSetItemDetail editable={editable} itemId={itemId} setId={taskSetId} /> : null}
      </Dialog>
    </section>
  )
}
