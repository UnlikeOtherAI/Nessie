import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { EditTaskChecklistBody, TaskChecklistRecord } from '@nessie/schemas'
import { MessageMarkdown } from '../../channels/MessageMarkdown'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { Notice } from '../../../primitives/Notice'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'

type Props = {
  taskId: string; step: TaskChecklistRecord['steps'][number]; readOnly: boolean; pending: boolean
  first: boolean; last: boolean
  edit: (change: EditTaskChecklistBody) => Promise<unknown>
  move: (direction: -1 | 1) => Promise<unknown>
}
export const TaskChecklistStep = ({ taskId, step, readOnly, pending, first, last, edit, move }: Props) => {
  const { t } = useTranslation('projects')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const draft = useDraft<Record<string, string>>(draftKey('task-checklist-step', `${taskId}:${step.key}`), { initial: {} })
  const draftRef = useRef(draft.draft)
  draftRef.current = draft.draft
  const field = (name: string, value: string) => {
    draft.setDraft((current) => ({ ...current, [name]: value }))
    setStatus(null)
  }
  const value = (name: 'title' | 'instructions' | 'result') => draft.draft[name] ?? step[name] ?? ''
  const run = async (action: () => Promise<unknown>, saved?: Record<string, string>) => {
    if (inFlight.current) return
    inFlight.current = true
    setSaving(true); setError(null); setStatus(null)
    try {
      await action()
      if (saved) draft.setDraft((current) => {
        const next = { ...current }
        for (const [name, sent] of Object.entries(saved)) if (draftRef.current[name] === sent) delete next[name]
        return next
      })
      setStatus(t('checklist.saved'))
    } catch (cause) {
      setError(formErrorMessage(cause, t('checklist.saveError')))
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }
  const busy = pending || saving
  return <div className="grid gap-2 border-b border-[color:var(--sep)] pb-4" data-testid="checklist-step">
    <label className="flex items-start gap-2 text-sm">
      <input aria-label={t('checklist.completeStep', { title: step.title })} checked={Boolean(step.completedAt)}
        className="mt-0.5 h-4 w-4 flex-none accent-[color:var(--accent)]" disabled={readOnly || busy}
        onChange={(event) => void run(() => edit({ action: 'update', stepKey: step.key,
          completed: event.target.checked }))} type="checkbox" />
      <span className="min-w-0"><strong className="break-words">{step.title}</strong>
        {step.instructions ? <MessageMarkdown renderInlineText={(text) => text}>
          {step.instructions}</MessageMarkdown> : null}
      </span>
    </label>
    {!readOnly ? <div className="flex flex-wrap gap-2">
      <button className="admin-button" disabled={busy} onClick={() => setEditing(!editing)} type="button">
        {t('checklist.editStep')}</button>
      <button aria-label={t('checklist.moveUp', { title: step.title })} className="admin-button"
        disabled={busy || first} onClick={() => void run(() => move(-1))} type="button">↑</button>
      <button aria-label={t('checklist.moveDown', { title: step.title })} className="admin-button"
        disabled={busy || last} onClick={() => void run(() => move(1))} type="button">↓</button>
      <button aria-label={t('checklist.removeStep', { title: step.title })} className="admin-button"
        disabled={busy} onClick={() => void run(() => edit({ action: 'remove', stepKey: step.key }))}
        type="button">{t('checklist.remove')}</button>
    </div> : null}
    {editing && !readOnly ? <div className="grid gap-2">
      <FormField label={t('checklist.stepTitle')}><Input aria-label={t('checklist.stepTitle')}
        maxLength={500} onChange={(event) => field('title', event.target.value)} value={value('title')} /></FormField>
      <FormField label={t('checklist.instructions')}><Textarea aria-label={t('checklist.instructions')}
        maxLength={10000} onChange={(event) => field('instructions', event.target.value)} rows={2}
        value={value('instructions')} /></FormField>
      <div><button className="admin-button" disabled={busy || !value('title').trim()}
        onClick={() => { const title = value('title'); const instructions = value('instructions')
          void run(() => edit({ action: 'update', stepKey: step.key, title, instructions }), { title, instructions }) }}
        type="button">{t('checklist.saveStep')}</button></div>
    </div> : null}
    <Textarea aria-label={t('checklist.resultFor', { title: step.title })} maxLength={10000}
      onChange={(event) => field('result', event.target.value)} placeholder={t('checklist.resultPlaceholder')}
      readOnly={readOnly} rows={2} value={readOnly ? step.result ?? '' : value('result')} />
    {!readOnly ? <div><button className="admin-button" disabled={busy}
      onClick={() => { const result = value('result')
        void run(() => edit({ action: 'update', stepKey: step.key, result: result || null }), { result }) }}
      type="button">{busy ? t('checklist.saving') : t('checklist.saveResult')}</button></div> : null}
    {status ? <p className="text-sm text-[color:var(--tx2)]" role="status">{status}</p> : null}
    {error ? <Notice tone="danger">{error}</Notice> : null}
  </div>
}
