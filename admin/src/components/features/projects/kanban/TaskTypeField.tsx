import { useTranslation } from 'react-i18next'

import { FieldLabel } from '../../../primitives/FieldLabel'
import { Notice } from '../../../primitives/Notice'
import { taskTypeName } from '../../../shared/task-type-presentation'
import { useBoardTaskTypes } from '../../../../facades/task-types/hooks'
import { TaskTypeMenu, type TaskTypeMenuOption } from './TaskTypeMenu'

/** The draft's value for "No type": the menu's rows are keyed by string. */
const NO_TYPE = 'none'

type TaskTypeFieldProps = {
  /**
   * The ticket's home board — the board whose types the field offers (a type
   * belongs to a board). Null until the project's boards load, or, in the
   * Create menu, until a board is chosen.
   */
  boardId: string | null
  disabled?: boolean
  onChange: (typeId: string | null) => void
  /** Closes the dialog as *Manage types…* is followed; the settings page is pushed over the board. */
  onLeave?: () => void
  projectId: string | null
  /** Why the field waits: the Create menu has no board until one is chosen. */
  waitingForBoard?: boolean
  value: string | null
  /**
   * An epic that holds this many tickets keeps an epic type (H6): the other
   * types are offered disabled, and the hint says what to do instead.
   */
  epicHolds?: number
  /**
   * What the chosen type takes the ticket out of: an epic that holds it (H3)
   * and its sprint (H8), because an epic is in neither.
   */
  leaving?: { epicTitle: string | null; sprint: boolean } | null
  /** A refusal of the save, worded, about this field. */
  error?: string
}

/**
 * What the ticket is on its board — Bug, Feature, Epic, or the board's own
 * words (docs/standards/ticket-types-and-epics.md). Part of the dialog's draft
 * and its explicit Save, as Priority is: *No type*, then the home board's
 * types each drawn with its mark, and *Manage types…* to the board's Types tab.
 */
export const TaskTypeField = ({
  boardId,
  disabled = false,
  onChange,
  onLeave,
  projectId,
  waitingForBoard = false,
  value,
  epicHolds = 0,
  error,
  leaving = null,
}: TaskTypeFieldProps) => {
  const { t } = useTranslation('projects')
  const typesQuery = useBoardTaskTypes(projectId, boardId)
  const types = typesQuery.data ?? []
  const holdsHint = epicHolds > 0 ? t('taskDialog.typeEpicHolds', { count: epicHolds }) : null
  const options: TaskTypeMenuOption[] = [
    { disabled: epicHolds > 0, glyph: 'minus', label: t('taskDialog.typeNone'), title: holdsHint ?? undefined, value: NO_TYPE },
    ...types.map((type) => ({
      disabled: epicHolds > 0 && type.role !== 'epic',
      label: taskTypeName(type, t),
      title: epicHolds > 0 && type.role !== 'epic' ? holdsHint ?? undefined : undefined,
      type,
      value: type.id,
    })),
  ]
  const leavingHint = leaving
    ? leaving.epicTitle !== null
      ? t(leaving.sprint ? 'taskDialog.typeLeavesEpicAndSprint' : 'taskDialog.typeLeavesEpic', { title: leaving.epicTitle })
      : leaving.sprint ? t('taskDialog.typeLeavesSprint') : null
    : null
  const loading = !boardId || typesQuery.isLoading
  const fieldId = 'task-type'

  return (
    <div className="grid gap-1.5" data-task-type-field>
      <FieldLabel htmlFor={fieldId}>{t('taskDialog.type')}</FieldLabel>
      <TaskTypeMenu
        ariaLabel={t('taskDialog.type')}
        disabled={disabled || loading}
        id={fieldId}
        manage={projectId && boardId
          ? {
              href: `/projects/${projectId}/boards/${boardId}/settings?tab=types`,
              label: t('taskDialog.typeManage'),
              onFollow: onLeave,
            }
          : null}
        onChange={(next) => onChange(next === NO_TYPE ? null : next)}
        // A type this board no longer has (deleted, or the ticket moved) is
        // not an option: the field shows No type until a real one is picked.
        options={options}
        value={value && types.some((type) => type.id === value) ? value : NO_TYPE}
      />
      {waitingForBoard ? (
        <p className="text-xs text-[color:var(--tx3)]">{t('taskDialog.typeChooseBoard')}</p>
      ) : null}
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
      {holdsHint ?? leavingHint ? (
        <p className="text-xs text-[color:var(--tx3)]" data-task-type-hint>{holdsHint ?? leavingHint}</p>
      ) : null}
      {typesQuery.isError ? (
        <Notice size="sm" tone="danger">
          {t('taskDialog.typeLoadError')}{' '}
          <button className="underline" onClick={() => void typesQuery.refetch()} type="button">
            {t('taskLabels.retry')}
          </button>
        </Notice>
      ) : null}
    </div>
  )
}
