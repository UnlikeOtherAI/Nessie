import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EditTaskChecklistBody } from '@nessie/schemas'
import { useCreateTaskChecklist, useEditTaskChecklist, useTaskChecklist } from '../../../../facades/tasks/checklists'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { Notice } from '../../../primitives/Notice'
import { EmptyState } from '../../../shared/EmptyState'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { TaskChecklistStep } from './TaskChecklistStep'

// Key the editor by task so pending saves/status never leak into the next dialog.
export const TaskChecklistTab = ({ taskId, readOnly = false }: { taskId: string; readOnly?: boolean }) =>
  <ChecklistEditor key={taskId} readOnly={readOnly} taskId={taskId} />

const ChecklistEditor = ({ taskId, readOnly }: { taskId: string; readOnly: boolean }) => {
  const { t } = useTranslation('projects')
  const checklist = useTaskChecklist(taskId)
  const create = useCreateTaskChecklist()
  const update = useEditTaskChecklist()
  const fields = useDraft<Record<string, string>>(draftKey('task-checklist', taskId), { initial: {} })
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const title = fields.draft.title ?? checklist.data?.title ?? ''
  const newStep = fields.draft.newStep ?? ''
  const busy = create.isPending || update.isPending
  const set = (key: string, value: string) => {
    fields.setDraft((draft) => ({ ...draft, [key]: value })); setStatus(null)
  }
  const clear = (key: string, saved: string) => fields.setDraft((draft) => {
    if (draft[key] !== saved) return draft
    const next = { ...draft }; delete next[key]; return next
  })
  const edit = async (change: EditTaskChecklistBody) => update.mutateAsync({ taskId, change })
  const save = async (action: () => Promise<unknown>) => {
    setError(null); setStatus(null)
    try { await action(); setStatus(t('checklist.saved')) }
    catch (cause) { setError(formErrorMessage(cause, t('checklist.saveError'))) }
  }
  if (checklist.isLoading) return <p className="text-sm text-[color:var(--tx2)]">{t('checklist.loading')}</p>
  if (checklist.isError) return <Notice tone="danger">{t('checklist.loadError')}</Notice>
  if (!checklist.data && readOnly) return <EmptyState>{t('checklist.empty')}</EmptyState>
  return <section className="grid gap-4" data-testid="task-checklist">
    {!checklist.data ? <EmptyState>{t('checklist.empty')}</EmptyState> : null}
    {readOnly ? <h3 className="text-sm font-semibold text-[color:var(--tx)]">{checklist.data?.title}</h3>
      : <FormField label={t('checklist.title')}><Input aria-label={t('checklist.title')} maxLength={500}
        onChange={(event) => set('title', event.target.value)} value={title} /></FormField>}
    {!readOnly ? <div><button className="admin-button admin-button-primary" disabled={busy || !title.trim()}
      onClick={() => void save(async () => {
        if (checklist.data) await edit({ action: 'rename', title })
        else await create.mutateAsync({ taskId, title, steps: [] })
        clear('title', title)
      })} type="button">{checklist.data ? t('checklist.saveTitle') : t('checklist.create')}</button></div> : null}
    {checklist.data?.steps.map((step, index, steps) => <TaskChecklistStep
      edit={edit} first={index === 0} key={step.id} last={index === steps.length - 1}
      move={async (direction) => {
        const keys = steps.map((entry) => entry.key)
        ;[keys[index], keys[index + direction]] = [keys[index + direction]!, keys[index]!]
        await edit({ action: 'reorder', stepKeys: keys })
      }} pending={busy} readOnly={readOnly} step={step} taskId={taskId} />)}
    {checklist.data && !readOnly ? <div className="grid gap-2">
      <FormField label={t('checklist.newStep')}><Input aria-label={t('checklist.newStep')} maxLength={500}
        onChange={(event) => set('newStep', event.target.value)} value={newStep} /></FormField>
      <div className="flex flex-wrap gap-2">
        <button className="admin-button" disabled={busy || !newStep.trim() || checklist.data.steps.length >= 200}
          onClick={() => void save(async () => { await edit({ action: 'add', title: newStep, instructions: '' })
            clear('newStep', newStep) })} type="button">{t('checklist.addStep')}</button>
        {checklist.data.steps.length === 0 ? <button className="admin-button" disabled={busy}
          onClick={() => void save(async () => { await edit({ action: 'delete' }) })}
          type="button">{t('checklist.removeChecklist')}</button> : null}
      </div>
    </div> : null}
    {status ? <p className="text-sm text-[color:var(--tx2)]" role="status">{status}</p> : null}
    {error ? <Notice tone="danger">{error}</Notice> : null}
  </section>
}
