import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'

import { useProjects } from '../../../../facades/projects/hooks'
import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { useToasts } from '../../../../providers/ToastProvider'
import { TaskDialog } from './LazyTaskDialog'

type CreateTicketDialogProps = {
  onClose: () => void
  open: boolean
}

/**
 * The Create menu's Ticket: the ordinary ticket dialog, opened away from any
 * board, so it asks which project and board the ticket goes to. The board is
 * not on screen to show the new card, so a toast says where it went and opens
 * it (AGENTS.md → "Rule zero": the ticket just made needs a doorway).
 */
export const CreateTicketDialog = ({ onClose, open }: CreateTicketDialogProps) => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const { data: projects = [] } = useProjects(open)

  const announce = (task: TaskRecord) => {
    const project = projects.find((candidate) => candidate.id === task.projectId)
    if (!project) return
    pushToast({
      body: task.title ?? '',
      onOpen: () => {
        void navigate(`/projects/${project.id}/board?task=${encodeURIComponent(task.id)}`)
      },
      title: t('taskDialog.ticketAdded', { project: project.name }),
    })
  }

  return <TaskDialog onClose={onClose} onCreated={announce} open={open} />
}
