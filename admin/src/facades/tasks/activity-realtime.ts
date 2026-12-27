import type { QueryClient } from '@tanstack/react-query'
import { TaskActivityChangeSchema, type TaskActivityChange, type TaskActivityEvent } from '@nessie/schemas'

import { taskKeys } from './keys'

/** Every part there is: what a frame that names none (a writer on the previous build) means. */
const EVERY_PART: readonly TaskActivityChange[] = TaskActivityChangeSchema.options

/**
 * `task.activity` for one ticket: refresh the reads that can hold what changed.
 *
 * The ticket's own activity (its comments, files, checklist, linked documents
 * and the tickets it holds) is named per part. The project's lists carry only
 * what a board card counts or lists — comments, files, an epic's tickets and the
 * tickets still waited for — so a checklist step or a linked document refreshes
 * none of them.
 */
export const invalidateTaskActivity = (queryClient: QueryClient, event: TaskActivityEvent): void => {
  const parts = new Set<TaskActivityChange>(event.changes ?? EVERY_PART)
  const { taskId, projectId } = event
  const refresh = (queryKey: readonly unknown[]) => void queryClient.invalidateQueries({ queryKey })

  refresh(taskKeys.history(taskId))
  if (parts.has('comments')) refresh(taskKeys.comments(taskId))
  if (parts.has('files')) refresh(taskKeys.attachments(taskId))
  if (parts.has('checklist')) refresh(taskKeys.checklist(taskId))
  if (parts.has('documents')) {
    refresh(taskKeys.documents(taskId))
    refresh(taskKeys.documentLinks(taskId))
  }
  if (parts.has('evals')) {
    refresh(taskKeys.evals(taskId))
    refresh(taskKeys.epicTicketsAll)
    refresh(taskKeys.listedAll)
    refresh(taskKeys.forProject())
  } else if (parts.has('grouping')) refresh(taskKeys.epicTickets(taskId))

  // Both ends list each other, and the frame names only the one that waits.
  if (parts.has('dependencies')) refresh(taskKeys.dependenciesAll)

  // A card, a ticket shown in a conversation and a board's counts read these.
  if (parts.has('comments') || parts.has('files') || parts.has('grouping') || parts.has('evals')
    || parts.has('dependencies')) {
    refresh(taskKeys.presented(taskId))
    refresh(taskKeys.forProject(projectId))
  }
}
