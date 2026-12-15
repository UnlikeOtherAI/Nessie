import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TaskChecklistRecord } from '@nessie/schemas'
import { MessageMarkdown } from '../../../shared/MessageMarkdown'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'

/** The typed parts of a step, each saved on its own. */
export type ChecklistStepText = 'instructions' | 'result' | 'title'

type Props = {
  step: TaskChecklistRecord['steps'][number]
  readOnly: boolean
  /** A write to the checklist is running: a move waits for it, so the order it sends is the stored one. */
  pending: boolean
  first: boolean
  last: boolean
  /** The field was left, or Enter pressed: what is waiting is sent now. */
  onCommit: () => void
  onComplete: (completed: boolean) => void
  onMove: (direction: -1 | 1) => void
  onRemove: () => void
  /** Typing: drawn at once and saved when it rests. */
  onType: (field: ChecklistStepText, value: string) => void
  /** The text a field shows: what is being typed, else what is stored. */
  text: (field: ChecklistStepText) => string
}

/**
 * One step of a ticket's checklist. Ticking it, moving it and removing it
 * happen when they are pressed; its title, instructions and result save when
 * typing rests or the field is left, through the checklist's one queue.
 */
export const TaskChecklistStep = ({
  step, readOnly, pending, first, last, onCommit, onComplete, onMove, onRemove, onType, text,
}: Props) => {
  const { t } = useTranslation('projects')
  const [editing, setEditing] = useState(false)
  return <div className="grid gap-2 border-b border-[color:var(--sep)] pb-4" data-testid="checklist-step">
    <label className="flex items-start gap-2 text-sm">
      <input aria-label={t('checklist.completeStep', { title: step.title })} checked={Boolean(step.completedAt)}
        className="mt-0.5 h-4 w-4 flex-none accent-[color:var(--accent)]" disabled={readOnly}
        onChange={(event) => onComplete(event.target.checked)} type="checkbox" />
      <span className="min-w-0"><strong className="break-words">{step.title}</strong>
        {step.instructions ? <MessageMarkdown renderInlineText={(value) => value}>
          {step.instructions}</MessageMarkdown> : null}
      </span>
    </label>
    {!readOnly ? <div className="flex flex-wrap gap-2">
      <button aria-expanded={editing} className="admin-button" onClick={() => setEditing(!editing)} type="button">
        {t('checklist.editStep')}</button>
      <button aria-label={t('checklist.moveUp', { title: step.title })} className="admin-button"
        disabled={pending || first} onClick={() => onMove(-1)} type="button">↑</button>
      <button aria-label={t('checklist.moveDown', { title: step.title })} className="admin-button"
        disabled={pending || last} onClick={() => onMove(1)} type="button">↓</button>
      <button aria-label={t('checklist.removeStep', { title: step.title })} className="admin-button"
        disabled={pending} onClick={onRemove} type="button">{t('checklist.remove')}</button>
    </div> : null}
    {editing && !readOnly ? <div className="grid gap-2">
      <FormField error={text('title').trim() ? undefined : t('checklist.stepTitleRequired')}
        label={t('checklist.stepTitle')}>
        <Input aria-label={t('checklist.stepTitle')} maxLength={500} onBlur={onCommit}
          onChange={(event) => onType('title', event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') onCommit() }} value={text('title')} />
      </FormField>
      <FormField label={t('checklist.instructions')}><Textarea aria-label={t('checklist.instructions')}
        maxLength={10000} onBlur={onCommit} onChange={(event) => onType('instructions', event.target.value)}
        rows={2} value={text('instructions')} /></FormField>
    </div> : null}
    <Textarea aria-label={t('checklist.resultFor', { title: step.title })} maxLength={10000}
      onBlur={readOnly ? undefined : onCommit}
      onChange={(event) => onType('result', event.target.value)} placeholder={t('checklist.resultPlaceholder')}
      readOnly={readOnly} rows={2} value={readOnly ? step.result ?? '' : text('result')} />
  </div>
}
