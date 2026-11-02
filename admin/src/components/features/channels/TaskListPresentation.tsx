import { useTranscriptRowState } from '../../primitives/transcript-row-state'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { readTaskListPresentation, TASK_LIST_PRESENTATION_PAGE_SIZE } from '@nessie/schemas'

import { type TaskRecord, useListedTasks } from '../../../facades/tasks/hooks'
import { useProjects } from '../../../facades/projects/hooks'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { TaskLineButton } from '../projects/kanban/KanbanCard'
import { ChatCardShell } from '../../shared/ChatCardShell'
import { TicketDialogOverChat } from './TicketDialogOverChat'

const EMPTY_IDS: readonly string[] = []

/**
 * Tickets an agent showed in the conversation, as the board's lines.
 *
 * The message carries only ids (`taskListPresentation`, written by
 * `ticket_list` / `ticket_search` with `present: true`). Each page of ten is
 * read back through `GET /api/tasks?ids=` as this reader, so the rows are the
 * tickets as they are now, and a ticket the reader may not see has no row —
 * the card says how many are missing rather than implying the list is whole.
 *
 * A row is the board's `TaskLineButton` — priority signal and title, without
 * the drag handle, because nothing in a conversation moves a ticket. Tapping
 * it opens the board's own ticket dialog over the conversation; the reader
 * never leaves the chat.
 */
export const TaskListPresentation = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const { t } = useTranslation('channels')
  const { t: tCommon } = useTranslation('common')
  const list = readTaskListPresentation(metadata)
  const taskIds = list?.taskIds ?? EMPTY_IDS
  const [page, setPage] = useTranscriptRowState('task-list:page', 0)
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  const pageCount = Math.max(1, Math.ceil(taskIds.length / TASK_LIST_PRESENTATION_PAGE_SIZE))
  const pageIds = useMemo(
    () => taskIds.slice(page * TASK_LIST_PRESENTATION_PAGE_SIZE, (page + 1) * TASK_LIST_PRESENTATION_PAGE_SIZE),
    [page, taskIds],
  )
  const tasksQuery = useListedTasks(pageIds)
  const { data: projects = [] } = useProjects()

  if (!list) return null

  // The server answers in its own order; the card keeps the order the agent's
  // read returned them in.
  const byId = new Map<string, TaskRecord>((tasksQuery.data ?? []).map((task) => [task.id, task]))
  const rows = pageIds.flatMap((id) => byId.get(id) ?? [])
  const hidden = tasksQuery.isSuccess ? pageIds.length - rows.length : 0
  // Which board this is, when the whole page is one project's: the question a
  // reader of a list of titles asks first.
  const projectIds = new Set(rows.map((task) => task.projectId))
  const projectName = projectIds.size === 1
    ? projects.find((project) => project.id === [...projectIds][0])?.name ?? null
    : null

  return (
    <ChatCardShell className="grid grid-cols-1 gap-2" testId="task-list-card">
      <div className="flex items-baseline gap-2 px-1">
        <span className="min-w-0 truncate text-sm font-semibold text-[color:var(--tx)]">
          {projectName ?? t('taskList.title')}
        </span>
        <span className="shrink-0 text-xs text-[color:var(--tx3)]">
          {t('taskList.count', { count: taskIds.length })}
        </span>
      </div>

      {tasksQuery.isPending ? (
        <div aria-busy="true" className="grid grid-cols-1 gap-1.5">
          {pageIds.map((id) => <SkeletonBlock className="h-11 w-full rounded-lg" key={id} />)}
        </div>
      ) : tasksQuery.isError ? (
        <p className="px-1 text-xs text-[color:var(--danger)]">
          {t('taskList.loadFailed')}
          <button className="ml-2 underline" onClick={() => void tasksQuery.refetch()} type="button">
            {t('taskPresentation.retry')}
          </button>
        </p>
      ) : (
        <ul className="grid list-none grid-cols-1 gap-1.5 p-0">
          {rows.map((task) => (
            <li key={task.id}>
              <TaskLineButton onOpen={(opened) => setOpenTaskId(opened.id)} task={task} />
            </li>
          ))}
        </ul>
      )}

      {hidden > 0 ? (
        <p className="px-1 text-xs text-[color:var(--tx3)]">{t('taskList.hidden', { count: hidden })}</p>
      ) : null}

      {openTaskId ? <TicketDialogOverChat onClose={() => setOpenTaskId(null)} taskId={openTaskId} /> : null}

      {pageCount > 1 ? (
        <div className="flex items-center gap-2 border-t border-[color:var(--sep)] px-1 pt-2">
          <button
            aria-label={tCommon('pagination.previousPage')}
            className="admin-button admin-button-secondary"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
            type="button"
          >
            {tCommon('pagination.previous')}
          </button>
          <span aria-live="polite" className="text-xs tabular-nums text-[color:var(--tx2)]">
            {tCommon('pagination.pageOf', { page: page + 1, total: pageCount })}
          </span>
          <button
            aria-label={tCommon('pagination.nextPage')}
            className="admin-button admin-button-secondary"
            disabled={page >= pageCount - 1}
            onClick={() => setPage(page + 1)}
            type="button"
          >
            {tCommon('pagination.next')}
          </button>
        </div>
      ) : null}
    </ChatCardShell>
  )
}
