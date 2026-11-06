import type { ReactNode } from 'react'
import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { useTranslation } from 'react-i18next'
import { FormActions } from '../../../shared/FormActions'
import { statusLabel } from './kanban-config'

type TaskDialogActionsProps = {
  readOnly?: boolean
  archived: boolean
  canSubmit: boolean
  canChangeStatus?: boolean
  onCancel: () => void
  onClose: () => void
  onRestore: () => void
  onUnarchive: () => void
  /** An open ticket's save line, beside Close: its fields save as they change. */
  saveStatus?: ReactNode
  task: TaskRecord | null | undefined
}

/**
 * The task dialog's footer: its lifecycle action, then Close — and, for a new
 * ticket, Create task. An open ticket has nothing to submit, only its save line.
 */
export const TaskDialogActions = ({
  readOnly = false,
  archived,
  canSubmit,
  canChangeStatus = true,
  onCancel,
  onClose,
  onRestore,
  onUnarchive,
  saveStatus,
  task,
}: TaskDialogActionsProps) => {
  const { t } = useTranslation('projects')
  return <FormActions
    className="md:col-span-2"
    destructive={
      task && !readOnly ? (
        task.archivedAt ? (
          <button
            className="text-xs font-semibold text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
            onClick={onUnarchive}
            type="button"
          >
            {t('taskDialog.unarchive')}
          </button>
        ) : !canChangeStatus ? null : archived ? (
          <button
            className="text-xs font-semibold text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
            onClick={onRestore}
            type="button"
          >
            {t('taskDialog.restoreStatus', { status: statusLabel(task.status, t) })}
          </button>
        ) : (
          <button
            className="text-xs font-semibold text-[color:var(--tx3)] hover:text-[color:var(--danger-text)]"
            onClick={onCancel}
            type="button"
          >
            {t('taskDialog.cancelTask')}
          </button>
        )
      ) : null
    }
  >
    {saveStatus}
    <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
      {t('taskDialog.close')}
    </button>
    {task ? null : (
      <button className="admin-button admin-button-primary" disabled={!canSubmit} type="submit">
        {t('taskDialog.createTask')}
      </button>
    )}
  </FormActions>
}
