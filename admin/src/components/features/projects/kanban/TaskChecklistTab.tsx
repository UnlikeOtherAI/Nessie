import { Skeleton } from '../../../primitives/Skeleton'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EditTaskChecklistBody, TaskChecklistRecord } from '@nessie/schemas'
import { useCreateTaskChecklist, useEditTaskChecklist, useTaskChecklist } from '../../../../facades/tasks/checklists'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useAutosave } from '../../../../hooks/useAutosave'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { Notice } from '../../../primitives/Notice'
import { EmptyState } from '../../../shared/EmptyState'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { SaveStatus } from '../../../shared/SaveStatus'
import { TaskChecklistStep, type ChecklistStepText } from './TaskChecklistStep'

// Key the editor by task so pending saves/status never leak into the next dialog.
export const TaskChecklistTab = ({ taskId, readOnly = false }: { taskId: string; readOnly?: boolean }) =>
  <ChecklistEditor key={taskId} readOnly={readOnly} taskId={taskId} />

/** One write to the checklist, named so a later write of the same thing replaces it in the queue. */
type ChecklistWrite = () => Promise<unknown>

/** The stored text a typed field stands for: `title`, or `step:<key>:<field>`. */
const storedText = (checklist: TaskChecklistRecord | null | undefined, key: string): string | undefined => {
  if (!checklist) return undefined
  if (key === 'title') return checklist.title
  const [, stepKey, field] = key.split(':') as [string, string, ChecklistStepText]
  const step = checklist.steps.find((entry) => entry.key === stepKey)
  return step ? step[field] ?? '' : undefined
}

/**
 * A ticket's checklist. Creating it, adding a step and removing the empty
 * checklist are buttons, because each makes or ends something; everything
 * else saves as it changes — a tick or a move when it is pressed, a title,
 * a step's wording or its result when typing rests or the field is left — and
 * the tab says how that went on one line.
 */
const ChecklistEditor = ({ taskId, readOnly }: { taskId: string; readOnly: boolean }) => {
  const { t } = useTranslation('projects')
  const checklist = useTaskChecklist(taskId)
  const create = useCreateTaskChecklist()
  const update = useEditTaskChecklist()
  // Words for what does not exist yet: the checklist's first title and the next step.
  const creation = useDraft<Record<string, string>>(draftKey('task-checklist', taskId), { initial: {} })
  // What is being typed into what exists, until the stored text catches up with it.
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const writes = useAutosave<Record<string, ChecklistWrite>>(async (patch) => {
    for (const write of Object.values(patch)) await write()
  }, (_patch, cause) => setError(formErrorMessage(cause, t('checklist.saveError'))))
  const { flush, save, saveAfterRest } = writes
  const data = checklist.data

  useEffect(() => {
    setTyped((current) => {
      const caughtUp = Object.keys(current).filter((key) => storedText(data, key) === current[key])
      if (caughtUp.length === 0) return current
      const next = { ...current }
      for (const key of caughtUp) delete next[key]
      return next
    })
  }, [data])

  const edit = (change: EditTaskChecklistBody) => update.mutateAsync({ taskId, change })
  const text = (key: string) => typed[key] ?? storedText(data, key) ?? ''
  const type = (key: string, value: string, write: ChecklistWrite | null) => {
    setTyped((current) => ({ ...current, [key]: value }))
    // An emptied title is held: it is never sent, and the field says why. A
    // no-op takes its place in the queue, so an earlier word is not sent either.
    saveAfterRest({ [key]: write ?? (async () => undefined) })
  }
  const act = (key: string, write: ChecklistWrite) => {
    setError(null)
    save({ [key]: write })
  }
  const busy = create.isPending || writes.state === 'saving'
  const creationTitle = creation.draft.title ?? ''
  const newStep = creation.draft.newStep ?? ''
  const setCreation = (key: 'newStep' | 'title', value: string) =>
    creation.setDraft((draft) => ({ ...draft, [key]: value }))
  const clearCreation = (key: 'newStep' | 'title', sent: string) => creation.setDraft((draft) => {
    if (draft[key] !== sent) return draft
    const next = { ...draft }; delete next[key]; return next
  })

  if (checklist.isLoading) return <Skeleton label={t('checklist.loading')} variant="list" />
  if (checklist.isError) return <Notice tone="danger">{t('checklist.loadError')}</Notice>
  if (!data && readOnly) return <EmptyState>{t('checklist.empty')}</EmptyState>
  const title = data ? text('title') : creationTitle
  return <section className="grid gap-4" data-testid="task-checklist">
    {!data ? <EmptyState>{t('checklist.empty')}</EmptyState> : null}
    {readOnly ? <h3 className="text-sm font-semibold text-[color:var(--tx)]">{data?.title}</h3>
      : <FormField error={data && !title.trim() ? t('checklist.titleRequired') : undefined}
        label={t('checklist.title')}>
        <Input aria-label={t('checklist.title')} maxLength={500}
          onBlur={data ? flush : undefined}
          onChange={(event) => {
            const value = event.target.value
            if (!data) return setCreation('title', value)
            type('title', value, value.trim() ? () => edit({ action: 'rename', title: value }) : null)
          }}
          onKeyDown={(event) => { if (event.key === 'Enter' && data) flush() }}
          value={title} />
      </FormField>}
    {!readOnly && !data ? <div><button className="admin-button admin-button-primary"
      disabled={busy || !title.trim()}
      onClick={() => {
        setError(null)
        void create.mutateAsync({ taskId, title, steps: [] })
          .then(() => clearCreation('title', title))
          .catch((cause: unknown) => setError(formErrorMessage(cause, t('checklist.saveError'))))
      }} type="button">{t('checklist.create')}</button></div> : null}
    {data?.steps.map((step, index, steps) => <TaskChecklistStep
      first={index === 0} key={step.id} last={index === steps.length - 1}
      onCommit={flush}
      onComplete={(completed) => act(`complete:${step.key}`,
        () => edit({ action: 'update', completed, stepKey: step.key }))}
      onMove={(direction) => {
        const keys = steps.map((entry) => entry.key)
        ;[keys[index], keys[index + direction]] = [keys[index + direction]!, keys[index]!]
        act('order', () => edit({ action: 'reorder', stepKeys: keys }))
      }}
      onRemove={() => act(`remove:${step.key}`, () => edit({ action: 'remove', stepKey: step.key }))}
      onType={(field, value) => type(`step:${step.key}:${field}`, value,
        field === 'title' && !value.trim() ? null
          : () => edit({ action: 'update', stepKey: step.key,
            ...(field === 'title' ? { title: value } : field === 'instructions' ? { instructions: value }
              : { result: value || null }) }))}
      pending={busy} readOnly={readOnly} step={step}
      text={(field) => text(`step:${step.key}:${field}`)} />)}
    {data && !readOnly ? <div className="grid gap-2">
      <FormField label={t('checklist.newStep')}><Input aria-label={t('checklist.newStep')} maxLength={500}
        onChange={(event) => setCreation('newStep', event.target.value)} value={newStep} /></FormField>
      <div className="flex flex-wrap gap-2">
        <button className="admin-button" disabled={busy || !newStep.trim() || data.steps.length >= 200}
          onClick={() => act('add', async () => {
            await edit({ action: 'add', instructions: '', title: newStep })
            clearCreation('newStep', newStep)
          })} type="button">{t('checklist.addStep')}</button>
        {data.steps.length === 0 ? <button className="admin-button" disabled={busy}
          onClick={() => act('delete', () => edit({ action: 'delete' }))}
          type="button">{t('checklist.removeChecklist')}</button> : null}
      </div>
    </div> : null}
    {readOnly ? null : <SaveStatus error={error} onRetry={writes.retry} state={writes.state} />}
  </section>
}
