import { useRef } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { TaskPrioritySchema } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { type TaskRecord, type TaskPriority, useSetTicketPriority } from '../../../facades/tasks/hooks'
import { useTranscriptRowState } from '../../primitives/transcript-row-state'

type Draft = { priority: TaskPriority; revision: string; previousPriority: TaskPriority }
export const TicketPriorityControl = ({ task, refresh }: { task: TaskRecord; refresh: () => void }) => {
  const { t } = useTranslation('channels')
  const { t: project } = useTranslation('projects')
  const { t: common } = useTranslation('common')
  const [draft, setDraft] = useTranscriptRowState<Draft | null>(`priority:${task.id}`, null)
  const save = useSetTicketPriority()
  const busy = useRef(false)
  const conflict = save.error instanceof ApiClientError && save.error.code === 'TASK_REVISION_CHANGED'
  const changed = draft !== null && (task.updatedAt !== draft.revision || task.priority !== draft.previousPriority)
  const priorityName = (priority: TaskPriority) => project(`taskDialog.priority.${priority}`)
  const apply = () => {
    if (!draft || busy.current) return
    busy.current = true
    save.mutate({ id: task.id, priority: draft.priority,
      expectedRevision: task.updatedAt, expectedPriority: task.priority }, {
      onSuccess: () => setDraft(null),
      onSettled: () => { busy.current = false },
    })
  }

  return <div className="flex flex-wrap items-center gap-2">
    <select aria-label={t('ticketTriage.priorityFor', { title: task.title ?? task.purpose ?? project('task.untitled') })}
      className="min-h-11 max-w-full" disabled={save.isPending} value={draft?.priority ?? task.priority}
      onChange={event => {
        const priority = TaskPrioritySchema.parse(event.target.value)
        save.reset()
        setDraft(priority === task.priority
          ? null : { priority, revision: task.updatedAt, previousPriority: task.priority })
      }}>
      {TaskPrioritySchema.options.map(priority =>
        <option key={priority} value={priority}>{priorityName(priority)}</option>)}
    </select>
    {draft && <>
      {changed && <span role="status" className="text-xs">
        {t('ticketTriage.changed', { current: priorityName(task.priority), intended: priorityName(draft.priority) })}
      </span>}
      {conflict && !changed && <button className="admin-button admin-button-secondary" type="button" onClick={refresh}>
        {common('retry')}
      </button>}
      {save.isError && !conflict && <span role="alert" className="text-xs">{t('ticketTriage.saveFailed')}</span>}
      <button className="admin-button admin-button-primary" type="button" disabled={save.isPending || (conflict && !changed)}
        onClick={apply}>{changed ? t('ticketTriage.applyLatest') : common('save')}</button>
      <button className="admin-button admin-button-secondary" type="button" disabled={save.isPending}
        onClick={() => { setDraft(null); save.reset() }}>{common('cancel')}</button>
    </>}
  </div>
}
