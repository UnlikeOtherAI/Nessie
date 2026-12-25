import { Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'

import { usePresentedTask } from '../../../facades/tasks/hooks'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { Notice } from '../../primitives/Notice'

// The board's dialog is the largest surface a conversation can open, and a
// conversation shows without it: its code loads beside the ticket's own read,
// which the dialog waits for either way (docs/standards/admin/first-load.md).
const TaskDialog = lazyDoorway(() =>
  import('../projects/kanban/TaskDialog').then((module) => module.TaskDialog))

/** Starts loading the ticket dialog, for the pointer-enter and focus of a row that opens one. */
export const preloadTicketDialog = TaskDialog.preload

/**
 * A ticket opened from a conversation, over the conversation.
 *
 * The board's own `TaskDialog`, not a chat-shaped copy of it: the same fields,
 * assignee picker, column, comments and files, under the same `viewerCanEdit`.
 * Opening it does not leave the conversation — the dialog is a modal on the
 * overlay layer, so Back and Escape close it and the reader is where they
 * were. Its detail is read fresh through the entitlement-gated task endpoint,
 * which also resolves the board and column the ticket is on now, whatever the
 * message said when it was written.
 */
export const TicketDialogOverChat = ({
  onClose,
  readOnly = false,
  taskId,
}: {
  readOnly?: boolean
  onClose: () => void
  taskId: string
}) => {
  const { t } = useTranslation('channels')
  const taskQuery = usePresentedTask(taskId)
  const task = taskQuery.data?.id === taskId ? taskQuery.data : null

  if (taskQuery.isError) {
    const refused = taskQuery.error instanceof ApiClientError
      && (taskQuery.error.status === 403 || taskQuery.error.status === 404)
    return (
      <Notice className="mt-2" role="alert" size="sm" tone="danger">
        {refused ? t('taskPresentation.unavailable') : t('taskPresentation.loadFailed')}
        {refused ? null : (
          <button className="ml-2 underline" onClick={() => void taskQuery.refetch()} type="button">
            {t('taskPresentation.retry')}
          </button>
        )}
        <button className="ml-2 underline" onClick={onClose} type="button">
          {t('taskPresentation.dismiss')}
        </button>
      </Notice>
    )
  }

  return (
    <Suspense fallback={null}>
      <TaskDialog
        readOnly={readOnly}
        boardId={task?.boardPlacement?.boardId}
        onClose={onClose}
        open={task !== null}
        projectId={task?.projectId ?? undefined}
        task={task}
        detailQuery={taskQuery}
        taskColumnId={task?.boardPlacement?.columnId}
      />
    </Suspense>
  )
}
