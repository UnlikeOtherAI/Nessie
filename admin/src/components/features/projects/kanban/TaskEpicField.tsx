import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { TaskTypeSummary } from '@nessie/schemas'

import { FieldLabel } from '../../../primitives/FieldLabel'
import { Icon } from '../../../primitives/icons'
import { TaskTypeMark } from '../../../shared/TaskTypeMark'
import { useBoardTaskTypes } from '../../../../facades/task-types/hooks'
import { type TaskRecord, usePresentedTask } from '../../../../facades/tasks/hooks'
import { TicketSearchPicker } from './TicketSearchPicker'
import { useTicketLink } from './useTicketLink'

type TaskEpicFieldProps = {
  id?: string
  /**
   * The ticket's home board: an epic and its tickets share one, so its epics
   * are the only ones offered. Null until the boards load, or — in the Create
   * menu — until a board is chosen.
   */
  boardId: string | null
  disabled?: boolean
  /** The draft's type is an epic's: an epic is in no epic, so the field is not drawn. */
  draftIsEpic: boolean
  onChange: (epicId: string | null) => void
  projectId: string | null
  /** The ticket being edited; absent while one is created. */
  task: TaskRecord | null | undefined
  /** The entitled detail already includes the current epic's title and type. */
  parent?: Shown | null
  value: string | null
  /** Why the field waits: the Create menu has no board until one is chosen. */
  waitingForBoard?: boolean
  /** A refusal of the save, worded, about this field. */
  error?: string
}

type Shown = { id: string; title: string | null; type: TaskTypeSummary | null }

/**
 * The epic a ticket sits in (docs/standards/ticket-types-and-epics.md) — part
 * of the dialog's draft and its one Save, as Type is. Drawn only where it can
 * hold something: a ticket that is not itself an epic, on a board that has an
 * epic type. The epics offered are the home board's, open ones first, found
 * through the one ticket search; *Open epic* opens the epic's own dialog in
 * this one's place, and Back returns here.
 */
export const TaskEpicField = ({
  id: fieldId = 'task-epic',
  boardId,
  disabled = false,
  draftIsEpic,
  error,
  onChange,
  parent,
  projectId,
  task,
  value,
  waitingForBoard = false,
}: TaskEpicFieldProps) => {
  const { t } = useTranslation('projects')
  const { t: commonT } = useTranslation('common')
  const ticketLink = useTicketLink(projectId)
  const typesQuery = useBoardTaskTypes(projectId, boardId)
  // Only an unrecognised selection (e.g. a prefilled create) needs another read.
  const [picked, setPicked] = useState<Shown | null>(null)
  const known = picked?.id === value ? picked : parent?.id === value ? parent : null
  const epicQuery = usePresentedTask(value && !known ? value : undefined)
  const hasEpicType = (typesQuery.data ?? []).some((type) => type.role === 'epic')
  if (draftIsEpic || (!waitingForBoard && !hasEpicType)) return null

  const shown: Shown | null = !value
    ? null
    : known ?? (epicQuery.data?.id === value
        ? { id: value, title: epicQuery.data.title ?? epicQuery.data.purpose, type: epicQuery.data.type }
        : null)

  return (
    // A long epic title must truncate inside the dialog, not widen it.
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5" data-task-epic-field>
      <FieldLabel htmlFor={fieldId}>{t('taskDialog.epic')}</FieldLabel>
      <TicketSearchPicker
        disabled={disabled || !boardId}
        emptyLabel={t('taskDialog.epicNoneFound')}
        exclude={task ? [task.id] : []}
        id={fieldId}
        label={t('taskDialog.epic')}
        noneLabel={t('taskDialog.epicNone')}
        onPick={(ticket) => {
          setPicked(ticket ? { id: ticket.id, title: ticket.title ?? ticket.purpose, type: ticket.type } : null)
          onChange(ticket?.id ?? null)
        }}
        search={boardId ? { boardId, isEpic: true } : null}
      >
        {shown?.type ? <TaskTypeMark type={shown.type} /> : null}
        <span className="min-w-0 flex-1 truncate" data-task-epic-value>
          {!value
            ? t('taskDialog.epicNone')
            : shown
              ? shown.title ?? t('task.untitled')
              // Still reading the epic: not yet known to be untitled.
              : epicQuery.isError ? t('task.untitled') : commonT('loading')}
        </span>
        <Icon className="text-[color:var(--tx3)]" name="chevronDown" size="xs" />
      </TicketSearchPicker>
      {task && value ? (
        <Link
          className="justify-self-start text-xs text-[color:var(--lnk)] hover:underline"
          data-task-epic-open
          {...ticketLink(value)}
        >
          {t('taskDialog.epicOpen')}
        </Link>
      ) : null}
      {waitingForBoard ? <p className="text-xs text-[color:var(--tx3)]">{t('taskDialog.typeChooseBoard')}</p> : null}
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}
