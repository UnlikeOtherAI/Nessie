import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../components/primitives/icons'
import { Pill } from '../../../components/primitives/Pill'
import { ColorSwatchPicker } from '../../../components/shared/ColorSwatchPicker'
import { Input } from '../../../components/shared/FormControls'
import { TaskTypeMark } from '../../../components/shared/TaskTypeMark'
import { taskTypeName } from '../../../components/shared/task-type-presentation'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  takenTypeFromError,
  type TaskTypeRecord,
  useUpdateBoardTaskType,
} from '../../../facades/task-types/hooks'
import { DeleteTaskTypeDialog } from './DeleteTaskTypeDialog'
import { TaskTypeIconPicker } from './TaskTypeIconPicker'

const iconButtonClass = [
  'flex h-8 w-8 flex-none items-center justify-center rounded text-[color:var(--tx3)]',
  'hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)] disabled:opacity-40 disabled:hover:bg-transparent',
].join(' ')

type TaskTypeRowProps = {
  boardId: string
  canAdminister: boolean
  index: number
  onSaveError: (message: string) => void
  onSaved: () => void
  projectId: string
  type: TaskTypeRecord
  types: readonly TaskTypeRecord[]
}

/**
 * One of a board's types in Board → Settings → Types: its mark, its name
 * (rename in place — Enter saves, Escape cancels), how many tickets carry it,
 * its colour and mark, its place in the board's order (buttons, so the order
 * is reachable by keyboard and on a phone) and Delete, which asks where its
 * tickets go.
 */
export const TaskTypeRow = ({
  boardId,
  canAdminister,
  index,
  onSaveError,
  onSaved,
  projectId,
  type,
  types,
}: TaskTypeRowProps) => {
  const { t } = useTranslation('projects')
  const update = useUpdateBoardTaskType(projectId, boardId)
  const name = taskTypeName(type, t)
  const [renaming, setRenaming] = useState(false)
  const [draftName, setDraftName] = useState(name)
  const [nameError, setNameError] = useState<string | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)

  const save = (patch: Parameters<typeof update.mutate>[0], errorKey: string) =>
    update.mutate(patch, {
      onError: (cause) => onSaveError(formErrorMessage(cause, t(errorKey))),
      onSuccess: onSaved,
    })

  const startRenaming = () => {
    setDraftName(name)
    setNameError(null)
    setRenaming(true)
  }

  const saveName = () => {
    const trimmed = draftName.trim()
    if (!trimmed || trimmed === name) {
      setRenaming(false)
      return
    }
    setNameError(null)
    update.mutate(
      { id: type.id, name: trimmed },
      {
        onError: (cause) =>
          setNameError(takenTypeFromError(cause)
            ? t('taskTypes.duplicateName')
            : formErrorMessage(cause, t('taskTypes.renameError'))),
        onSuccess: () => {
          setRenaming(false)
          onSaved()
        },
      },
    )
  }

  return (
    <li className="grid gap-1 py-2" data-type-id={type.id}>
      {/* The count sits under the name, so the controls keep one line from a
          desktop down to a phone. */}
      <div className="flex items-center gap-2">
        <TaskTypeMark type={type} />
        <div className="grid min-w-0 flex-1 justify-items-start">
          {renaming ? (
            <Input
              aria-label={t('taskTypes.nameOf', { name })}
              autoFocus
              className="w-full max-w-xs"
              maxLength={40}
              onChange={(event) => setDraftName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  saveName()
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  setNameError(null)
                  setRenaming(false)
                }
              }}
              size="compact"
              value={draftName}
            />
          ) : (
            <span className="flex min-w-0 max-w-full items-center gap-1.5">
              <button
                className="min-w-0 truncate rounded px-1 text-left text-sm font-medium text-[color:var(--tx)] enabled:hover:bg-[color:var(--overlay)] disabled:cursor-default"
                disabled={!canAdminister}
                onClick={startRenaming}
                title={canAdminister ? t('taskTypes.rename', { name }) : undefined}
                type="button"
              >
                {name}
              </button>
              {/* What it is, fixed when it was made: the one part the platform acts on. */}
              {type.role === 'epic' ? (
                <span className="flex-none" data-type-holds-tickets title={t('taskTypes.roleFixed')}>
                  <Pill size="sm" tone="muted" uppercase={false}>{t('taskTypes.holdsTickets')}</Pill>
                </span>
              ) : null}
            </span>
          )}
          <span className="px-1 text-xs text-[color:var(--tx3)]">
            {type.taskCount > 0 ? t('taskTypes.ticketCount', { count: type.taskCount }) : t('taskTypes.noTickets')}
          </span>
        </div>
        <span className="flex flex-none items-center gap-1.5">
          <ColorSwatchPicker
            disabled={!canAdminister}
            label={t('taskTypes.colourOf', { name })}
            onChange={(color) => save({ color, id: type.id }, 'taskTypes.recolourError')}
            value={type.color}
          />
          <TaskTypeIconPicker
            disabled={!canAdminister}
            label={t('taskTypes.iconOf', { name })}
            onChange={(icon) => save({ icon, id: type.id }, 'taskTypes.iconError')}
            value={type.icon}
          />
          {canAdminister ? (
            <>
              <button
                aria-label={t('taskTypes.moveUp', { name })}
                className={iconButtonClass}
                disabled={index === 0 || update.isPending}
                onClick={() => save({ id: type.id, position: index - 1 }, 'taskTypes.reorderError')}
                type="button"
              >
                <Icon name="arrowUp" size="md" />
              </button>
              <button
                aria-label={t('taskTypes.moveDown', { name })}
                className={iconButtonClass}
                disabled={index === types.length - 1 || update.isPending}
                onClick={() => save({ id: type.id, position: index + 1 }, 'taskTypes.reorderError')}
                type="button"
              >
                <Icon name="arrowDown" size="md" />
              </button>
              <button
                aria-label={t('taskTypes.delete', { name })}
                className={iconButtonClass}
                onClick={() => setDeleteOpen(true)}
                type="button"
              >
                <Icon name="trash" size="md" />
              </button>
            </>
          ) : null}
        </span>
      </div>
      {nameError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{nameError}</p> : null}
      {deleteOpen ? (
        <DeleteTaskTypeDialog
          boardId={boardId}
          onClose={() => setDeleteOpen(false)}
          onDeleted={onSaved}
          open={deleteOpen}
          projectId={projectId}
          type={type}
          types={types}
        />
      ) : null}
    </li>
  )
}
