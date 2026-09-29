import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '../../../components/shared/Dialog'
import { FormField } from '../../../components/shared/FormField'
import { Select } from '../../../components/shared/FormControls'
import { taskTypeName } from '../../../components/shared/task-type-presentation'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { type TaskTypeRecord, useDeleteBoardTaskType } from '../../../facades/task-types/hooks'

/** The select's value for "No type"; `''` is "not chosen yet". */
const NO_TYPE = 'none'

type DeleteTaskTypeDialogProps = {
  boardId: string
  onClose: () => void
  onDeleted: () => void
  open: boolean
  projectId: string
  type: TaskTypeRecord
  /** The board's types, the one being deleted among them. */
  types: readonly TaskTypeRecord[]
}

/**
 * Deleting a type moves its tickets first, to another type of the board or to
 * none, and the person says which: the choice starts unmade and Delete waits
 * for it, because "No type" is a decision too and never a default. A type no
 * ticket carries needs no choice. A refusal from the server lands on the
 * select, the field it is about.
 */
export const DeleteTaskTypeDialog = ({
  boardId,
  onClose,
  onDeleted,
  open,
  projectId,
  type,
  types,
}: DeleteTaskTypeDialogProps) => {
  const { t } = useTranslation('projects')
  const remove = useDeleteBoardTaskType(projectId, boardId)
  const [replacement, setReplacement] = useState('')
  const [error, setError] = useState<string | undefined>()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const name = taskTypeName(type, t)
  const ticketCount = type.taskCount
  const others = types.filter((candidate) => candidate.id !== type.id)

  useEffect(() => {
    if (!open) return
    setReplacement('')
    setError(undefined)
  }, [open, type.id])

  const choiceMade = ticketCount === 0 || replacement !== ''
  const confirm = () => {
    if (!choiceMade || remove.isPending) return
    setError(undefined)
    remove.mutate(
      { id: type.id, replacementTypeId: replacement && replacement !== NO_TYPE ? replacement : null },
      {
        onError: (cause) => setError(formErrorMessage(cause, t('taskTypes.deleteError'))),
        onSuccess: () => {
          onDeleted()
          onClose()
        },
      },
    )
  }

  return (
    <Dialog
      dismissDisabled={remove.isPending}
      initialFocusRef={cancelRef}
      onClose={onClose}
      open={open}
      title={t('taskTypes.deleteTitle', { name })}
    >
      {ticketCount > 0 ? (
        <div className="grid gap-3" data-testid="delete-type-replacement">
          <p className="text-sm text-[color:var(--tx2)]">{t('taskTypes.deleteBody', { count: ticketCount, name })}</p>
          <FormField error={error} label={t('taskTypes.replacementLabel')}>
            <Select
              disabled={remove.isPending}
              onChange={(event) => {
                setReplacement(event.target.value)
                setError(undefined)
              }}
              value={replacement}
            >
              <option disabled value="">{t('taskTypes.replacementChoose')}</option>
              <option value={NO_TYPE}>{t('taskTypes.noType')}</option>
              {others.map((other) => (
                <option key={other.id} value={other.id}>{taskTypeName(other, t)}</option>
              ))}
            </Select>
          </FormField>
        </div>
      ) : (
        <div className="grid gap-2">
          <p className="text-sm text-[color:var(--tx2)]">{t('taskTypes.deleteNoTickets')}</p>
          {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-5">
        <button
          className="admin-button admin-button-secondary"
          disabled={remove.isPending}
          onClick={onClose}
          ref={cancelRef}
          type="button"
        >
          {t('common.cancel')}
        </button>
        <button
          className="admin-button admin-button-danger"
          data-testid="delete-type-confirm"
          disabled={!choiceMade || remove.isPending}
          onClick={confirm}
          type="button"
        >
          {t('taskTypes.deleteType')}
        </button>
      </div>
    </Dialog>
  )
}
