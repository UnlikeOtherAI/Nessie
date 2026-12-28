import type { ReactNode } from 'react'
import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { useTranslation } from 'react-i18next'
import { FormActions } from '../../../shared/FormActions'
import { statusLabel } from './kanban-config'

type TaskDialogActionsProps = {
  readOnly?: boolean
  archived: boolean
  canSubmit: boolean
  pending: boolean
  canChangeStatus?: boolean
  onCancel: () => void
  onClose: () => void
  onRestore: (status: 'inbox' | 'in_progress') => void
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
  pending,
  saveStatus,
  task,
}: TaskDialogActionsProps) => {
  const { t } = useTranslation('projects')
  const failed = task?.status === 'failed'
  return <FormActions
    className="md:col-span-2"
    destructive={
      task && !readOnly ? (
        task.archivedAt ? (
          <button
            className="text-xs font-semibold text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
            disabled={!canSubmit}
            onClick={onUnarchive}
            type="button"
          >
            {t('taskDialog.unarchive')}
          </button>
        ) : !canChangeStatus ? null : archived ? (
          <button
            className="text-xs font-semibold text-[color:var(--tx3)] hover:text-[color:var(--tx)]"
            disabled={!canSubmit}
            onClick={() => onRestore(failed ? 'in_progress' : 'inbox')}
            type="button"
          >
            {failed ? t('taskDialog.restoreFailed') : t('taskDialog.restoreStatus', { status: statusLabel(task.status, t) })}
          </button>
        ) : (
          <button
            className="text-xs font-semibold text-[color:var(--tx3)] hover:text-[color:var(--danger-text)]"
            disabled={!canSubmit}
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
    <button className="admin-button admin-button-secondary" disabled={pending} onClick={onClose} type="button">
      {t('taskDialog.close')}
    </button>
    {task ? null : (
      <button className="admin-button admin-button-primary" disabled={!canSubmit} type="submit">
        {t('taskDialog.createTask')}
      </button>
    )}
  </FormActions>
}
