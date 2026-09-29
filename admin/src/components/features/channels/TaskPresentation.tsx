import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TaskPresentationMessageMetadataSchema } from '@nessie/schemas'
import { TaskCardButton } from '../projects/kanban/KanbanCard'
import { usePresentedTask } from '../../../facades/tasks/hooks'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { TicketDialogOverChat } from './TicketDialogOverChat'

const CHANGE_LABEL: Record<string, string> = {
  status: 'moved',
  assignee: 'reassigned',
}

/**
 * A ticket, shown in chat as the card it is on the board.
 *
 * The board's own `KanbanCardContent` draws it — the same component, not a
 * second drawing of one, which is what keeps a Linear ticket in a conversation
 * looking like the Linear ticket on the board.
 *
 * The message carries only an id (see `TaskPresentationMessageMetadataSchema`),
 * and the task is read back through the ordinary entitlement-gated endpoint.
 * A reader who may not see it gets the refusal below rather than a card — and
 * because the check is the endpoint's, that holds however the message reached
 * them.
 *
 * Tapping it opens the board's ticket dialog over the conversation
 * (`TicketDialogOverChat`); the reader never leaves the chat to read or
 * assign it.
 */
export const TaskPresentation = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const { t } = useTranslation('channels')
  const parsed = TaskPresentationMessageMetadataSchema.safeParse(metadata)
  const presentation = parsed.success ? parsed.data.taskPresentation : undefined
  const taskQuery = usePresentedTask(presentation?.taskId)
  const [open, setOpen] = useState(false)

  if (!presentation) return null
  if (taskQuery.isLoading) {
    return (
      <SkeletonBlock className="mt-2 h-24 w-full max-w-sm rounded-lg border border-[color:var(--sep)]" />
    )
  }
  if (taskQuery.isError || !taskQuery.data) {
    return (
      <div className="mt-2 max-w-sm rounded-lg border border-[color:var(--sep)] px-3 py-2 text-sm text-[color:var(--tx3)]">
        {t('taskPresentation.unavailable')}
      </div>
    )
  }

  const task = taskQuery.data
  const changes = (presentation.changes ?? [])
    .map((change) => CHANGE_LABEL[change] ? t(`taskPresentation.change.${CHANGE_LABEL[change]}`) : change)
    .join(' and ')

  return (
    <div className="mt-2 max-w-sm">
      {changes ? (
        <p className="mb-1 text-xs text-[color:var(--tx3)]">{t('taskPresentation.ticketChanges', { changes })}</p>
      ) : null}
      <TaskCardButton onOpen={() => setOpen(true)} projectName={null} showProject={false} task={task} />
      {open ? <TicketDialogOverChat onClose={() => setOpen(false)} taskId={task.id} /> : null}
    </div>
  )
}
