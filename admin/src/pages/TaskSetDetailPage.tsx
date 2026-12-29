import { useState } from 'react'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { Link, useParams } from 'react-router-dom'
import { useBatchJob } from '../components/features/task-sets/useBatchJob'
import { formErrorMessage } from '../facades/forms/form-errors'
import { BATCH_JOBS_PATH } from '../navigation/task-sets'
import { PageBody, PageFooter, Section } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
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
  const { taskSetId = '' } = useParams<{ taskSetId: string }>()
  const navigate = useOpenRoute()
  const [submittingItem, setSubmittingItem] = useState(false)
  const { t, query, action, adding, setAdding, itemId, rows, set, selectItem,
    editable, receiverOnly, actions, processor, form } = useBatchJob(taskSetId)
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
              <summary className="cursor-pointer font-semibold">
                {editable ? t('detail.edit') : receiverOnly ? t('detail.changeReceiver') : t('detail.configuration')}
              </summary>
              <div className="pt-5">
                {form ? <TaskSetForm key={form.identity} {...form} />
                  : <p className="whitespace-pre-wrap text-sm">{set.instructions || t('detail.noInstructions')}</p>}
              </div>
            </details>
          </> : null}
        </QueryState>
      </PageBody>
      <PageFooter><PaginationFooter {...rows} /></PageFooter>
      <Dialog dismissDisabled={submittingItem} onClose={() => setAdding(false)} open={adding}
        size="lg" title={t('detail.addItemDialog')}>
        <TaskSetItemEditor onSaved={() => setAdding(false)} onSubmitting={setSubmittingItem} setId={taskSetId} />
      </Dialog>
      <Dialog onClose={() => selectItem()} open={Boolean(itemId)} size="lg" title={t('detail.itemDialog')}>
        {itemId ? <TaskSetItemDetail editable={editable} itemId={itemId} setId={taskSetId} /> : null}
      </Dialog>
    </section>
  )
}
