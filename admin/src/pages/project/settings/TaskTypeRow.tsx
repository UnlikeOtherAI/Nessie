import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../../components/primitives/icons'
import { Pill } from '../../../components/primitives/Pill'
import { ColorSwatchPicker } from '../../../components/shared/ColorSwatchPicker'
import { Input } from '../../../components/shared/FormControls'
import { TaskTypeMark } from '../../../components/shared/TaskTypeMark'
import { SortableSettingsItem } from '../../../components/shared/SortableSettingsList'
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
  'flex h-11 w-11 flex-none items-center justify-center rounded text-[color:var(--tx3)]',
  'hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)] disabled:opacity-40 disabled:hover:bg-transparent',
].join(' ')

type TaskTypeRowProps = {
  boardId: string
  canAdminister: boolean
  disabled?: boolean
  onSaveError: (message: string) => void
  onSaved: () => void
  projectId: string
  type: TaskTypeRecord
  types: readonly TaskTypeRecord[]
}

/**
 * One of a board's types in Board → Settings → Types: its mark, its name
 * (rename in place — Enter saves, Escape cancels), how many tickets carry it,
 * its colour and mark, a shared drag handle, and Delete, which asks where its
 * tickets go. Edit opens the name field with explicit Save and Cancel actions.
 */
export const TaskTypeRow = ({
  boardId,
  canAdminister,
  disabled = false,
  onSaveError,
  onSaved,
  projectId,
  type,
  types,
}: TaskTypeRowProps) => {
  const { t } = useTranslation('projects')
  const { t: common } = useTranslation('common')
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
    if (!trimmed || update.isPending || disabled) return
    if (trimmed === name) {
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
    <SortableSettingsItem
      as="li"
      className="grid gap-1 py-2"
      disabled={!canAdminister || disabled || update.isPending || renaming}
      id={type.id}
      label={name}
    >
      {(handle) => <>
      {/* The count stays with the name; controls wrap onto a second line on phones. */}
      <div className="flex flex-wrap items-center gap-2" data-type-id={type.id}>
        {canAdminister ? handle : null}
        <TaskTypeMark type={type} />
        <div className="grid min-w-32 flex-1 justify-items-start">
          {renaming ? (
            <Input
              aria-label={t('taskTypes.nameOf', { name })}
              autoFocus
              className="min-h-11 w-full max-w-xs"
              disabled={disabled || update.isPending}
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
                disabled={!canAdminister || disabled || update.isPending}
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
        <span className="ml-auto flex flex-wrap items-center gap-1.5 [&_button]:min-h-11 [&_button]:min-w-11">
          <ColorSwatchPicker
            disabled={!canAdminister || disabled || update.isPending}
            label={t('taskTypes.colourOf', { name })}
            onChange={(color) => save({ color, id: type.id }, 'taskTypes.recolourError')}
            value={type.color}
          />
          <TaskTypeIconPicker
            disabled={!canAdminister || disabled || update.isPending}
            label={t('taskTypes.iconOf', { name })}
            onChange={(icon) => save({ icon, id: type.id }, 'taskTypes.iconError')}
            value={type.icon}
          />
          {canAdminister ? (
            <>
              {renaming ? <>
                <button
                  className="admin-button admin-button-primary admin-button-compact min-h-11"
                  disabled={!draftName.trim() || disabled || update.isPending}
                  onClick={saveName}
                  type="button"
                >{common('save')}</button>
                <button
                  className="admin-button admin-button-secondary admin-button-compact min-h-11"
                  disabled={disabled || update.isPending}
                  onClick={() => { setNameError(null); setRenaming(false) }}
                  type="button"
                >{t('common.cancel')}</button>
              </> : <button
                aria-label={t('taskTypes.edit', { name })}
                className={iconButtonClass}
                disabled={disabled || update.isPending}
                onClick={startRenaming}
                title={t('taskTypes.edit', { name })}
                type="button"
              ><Icon name="pencil" size="md" /></button>}
              <button
                aria-label={t('taskTypes.delete', { name })}
                className={iconButtonClass}
                disabled={disabled || update.isPending}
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
      </>}
    </SortableSettingsItem>
  )
}
