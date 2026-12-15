import { useTranslation } from 'react-i18next'
import type { TaskEvalRecord } from '@nessie/schemas'
import { Icon } from '../../../primitives/icons'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import { MessageMarkdown } from '../../../shared/MessageMarkdown'
import { TaskEvalLinkList, TaskEvalLinksEditor, type EvalLinkDraft } from './TaskEvalLinks'

/** The typed parts of an eval, each saved on its own. */
export type EvalText = 'description' | 'title'

type Props = {
  entry: TaskEvalRecord
  readOnly: boolean
  /** A write is running: a move waits for it, so the order it sends is the stored one. */
  pending: boolean
  first: boolean
  last: boolean
  open: boolean
  onToggleOpen: () => void
  editing: boolean
  onEditing: (editing: boolean) => void
  onCheck: (checked: boolean) => void
  onMove: (direction: -1 | 1) => void
  onRemove: () => void
  /** The text a field shows: what is being typed, else what is stored. */
  text: (field: EvalText) => string
  /** Typing: drawn at once and saved when it rests. */
  onType: (field: EvalText, value: string) => void
  /** The field was left, or Enter pressed: what is waiting is sent now. */
  onCommit: () => void
  links: readonly EvalLinkDraft[]
  onLinks: (next: EvalLinkDraft[], immediate?: boolean) => void
}

/**
 * One eval: a tick box and its title. Clicking the title opens what to check
 * and the links that help; a person who may edit the ticket edits, moves or
 * removes it from there. Ticking saves when pressed, wording when typing rests.
 */
export const TaskEvalRow = ({
  entry, readOnly, pending, first, last, open, onToggleOpen, editing, onEditing,
  onCheck, onMove, onRemove, text, onType, onCommit, links, onLinks,
}: Props) => {
  const { t } = useTranslation('projects')
  const detailed = Boolean(entry.description) || entry.links.length > 0
  return (
    <li className="grid min-w-0 gap-2 py-1" data-task-eval={entry.id} data-testid="task-eval">
      <div className="flex min-w-0 items-start gap-1">
        <label className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center">
          <input
            aria-label={entry.title}
            checked={entry.checked}
            className="h-4 w-4 accent-[color:var(--accent)]"
            data-task-eval-check
            disabled={readOnly}
            onChange={(event) => onCheck(event.target.checked)}
            type="checkbox"
          />
        </label>
        <button
          aria-expanded={open}
          className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left text-sm hover:bg-[color:var(--overlay-weak)]"
          data-task-eval-open
          onClick={onToggleOpen}
          type="button"
        >
          <span className={`min-w-0 flex-1 break-words ${entry.checked ? 'text-[color:var(--tx2)]' : 'text-[color:var(--tx)]'}`}>
            {entry.title}
          </span>
          {entry.links.length ? <Icon className="shrink-0 text-[color:var(--tx3)]" name="link" size="xs" /> : null}
          <Icon className="shrink-0 text-[color:var(--tx3)]" name={open ? 'chevronDown' : 'chevronRight'} size="xs" />
        </button>
      </div>

      {open && !editing ? (
        <div className="grid min-w-0 gap-2 pl-10">
          {entry.description ? (
            <div className="min-w-0 text-sm text-[color:var(--tx2)]">
              <MessageMarkdown renderInlineText={(value) => value}>{entry.description}</MessageMarkdown>
            </div>
          ) : null}
          {entry.links.length ? <TaskEvalLinkList links={entry.links} /> : null}
          {!detailed ? <p className="text-sm text-[color:var(--tx3)]">{t('evals.noDetails')}</p> : null}
          {readOnly ? null : (
            <div className="flex flex-wrap gap-2">
              <button className="admin-button admin-button-secondary admin-button-compact"
                data-task-eval-edit onClick={() => onEditing(true)} type="button">{t('evals.edit')}</button>
              <button aria-label={t('evals.moveUp', { title: entry.title })}
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={pending || first} onClick={() => onMove(-1)} type="button">↑</button>
              <button aria-label={t('evals.moveDown', { title: entry.title })}
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={pending || last} onClick={() => onMove(1)} type="button">↓</button>
              <button aria-label={t('evals.removeNamed', { title: entry.title })}
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={pending} onClick={onRemove} type="button">{t('evals.remove')}</button>
            </div>
          )}
        </div>
      ) : null}

      {open && editing && !readOnly ? (
        <div className="grid min-w-0 gap-3 pl-10" data-testid="task-eval-editor">
          <FormField error={text('title').trim() ? undefined : t('evals.titleRequired')} label={t('evals.evalTitle')}>
            <Input aria-label={t('evals.evalTitle')} maxLength={500} onBlur={onCommit}
              onChange={(event) => onType('title', event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') onCommit() }} value={text('title')} />
          </FormField>
          <FormField label={t('evals.description')}>
            <Textarea aria-label={t('evals.description')} maxLength={10000} onBlur={onCommit}
              onChange={(event) => onType('description', event.target.value)}
              placeholder={t('evals.descriptionPlaceholder')} rows={3} value={text('description')} />
          </FormField>
          <TaskEvalLinksEditor drafts={links} onChange={onLinks} onCommit={onCommit} pending={pending} />
          <div>
            <button className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => { onCommit(); onEditing(false) }} type="button">{t('evals.doneEditing')}</button>
          </div>
        </div>
      ) : null}
    </li>
  )
}
