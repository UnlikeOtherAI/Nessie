import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { KanbanBoard } from '../../components/features/projects/kanban/KanbanBoard'
import { BoardListView } from '../../components/features/projects/kanban/BoardListView'
import { BoardEpicsProvider } from '../../components/features/projects/kanban/board-epics'
import { ALL_ASSIGNEES } from '../../components/features/projects/kanban/board-assignee-filter'
import { ALL_TYPES } from '../../components/features/projects/kanban/board-type-filter'
import type { BoardColumnView } from '../../components/features/projects/kanban/kanban-config'
import type { BoardRecord } from '../../facades/boards/hooks'
import { useProjects } from '../../facades/projects/hooks'
import { useMoveTask } from '../../facades/tasks/hooks'
import { useClearProjectAttention } from '../../facades/alerts/clear-project-attention'
import { EmptyState } from '../../components/shared/EmptyState'
import { QueryState } from '../../components/shared/QueryState'
import { Skeleton } from '../../components/primitives/Skeleton'
import { Notice } from '../../components/primitives/Notice'
import { useBoardTicketWork } from '../../facades/ticket-work/hooks'
import { useBoardChrome } from './useBoardChrome'

type ProjectBoardTabProps = {
  canModifyProject: boolean
  board: BoardRecord | null
  /** The List view's `+` on an epic; absent where nothing may be added (an archived board). */
  onAddToEpic?: (epicId: string) => void
  onOpenTask: (task: { id: string }) => void
  projectId: string
}

export const ProjectBoardTab = ({
  board, canModifyProject, onAddToEpic, onOpenTask, projectId,
}: ProjectBoardTabProps) => {
  const { t } = useTranslation('projects')
  // The header owns the controls; this owns the board. Both read the same URL
  // and the same query cache through `useBoardChrome`, so there is one answer
  // to what is on screen rather than a prop chain through the page.
  const chrome = useBoardChrome(projectId, board?.id, canModifyProject)
  const {
    assignee, setAssignee, setTypeFilter, showArchived, tasks, tasksQuery, typeFilter, view, visibleTasks,
  } = chrome
  const { data: projects = [] } = useProjects()
  const archived = Boolean(projects.find((project) => project.id === projectId)?.archivedAt)
  const moveTask = useMoveTask()
  // Agents' ticket work on this board: badges and card dots.
  const { data: ticketWork } = useBoardTicketWork(canModifyProject ? projectId : undefined, board?.id)
  useClearProjectAttention(projectId, 'task_assigned', tasksQuery.isSuccess && !tasksQuery.isStale)

  const projectNameById = useMemo(
    () => Object.fromEntries(projects.map((project) => [project.id, project.name])),
    [projects],
  )

  const columns: BoardColumnView[] = board?.columns ?? []
  // The board read's epics: a child's card names one, and the List view draws them.
  const epics = chrome.epics
  // While a filter narrows the board, the List view opens every group.
  const filterKey = assignee !== ALL_ASSIGNEES || typeFilter !== ALL_TYPES ? `${assignee}|${typeFilter}` : null

  const handleMove = (taskId: string, columnId: string, position: number) => {
    return moveTask.mutateAsync({ id: taskId, columnId, position })
  }

  if (!board) return null
  if (chrome.displayLoading) {
    return <Skeleton variant="board" />
  }
  if (chrome.displayUnavailable) {
    return <QueryState errorLabel={t('board.tasksError')} loadingLabel={t('board.loadingTasks')} query={tasksQuery}>
      {() => null}
    </QueryState>
  }
  return (
    // No bottom padding: the column tracks run to the window's bottom edge,
    // so the board reads as tracks running off the screen rather than panels
    // floating above a dead band. Top and sides keep their gutter.
    <div className="flex h-full min-h-0 flex-col gap-3 px-4 pt-4">
      {tasksQuery.isError && (tasksQuery.data || chrome.isRestored) ? (
        <Notice role="alert" tone="warning">
          {t('board.refreshWarning')}{' '}
          <button className="underline" onClick={() => void tasksQuery.refetch()} type="button">{t('board.retry')}</button>
        </Notice>
      ) : null}
      <BoardEpicsProvider epics={epics}>
      <div className="min-h-0 flex-1">
        {tasksQuery.isError && !tasksQuery.data && !chrome.isRestored ? (
          <QueryState errorLabel={t('board.tasksError')} loadingLabel={t('board.loadingTasks')} query={tasksQuery}>
            {() => null}
          </QueryState>
        ) : visibleTasks.length === 0 && tasks.length > 0 ? (
          // Empty columns under a filter would otherwise read as "nobody is
          // working on anything"; the board is not empty, this view is.
          <EmptyState
            action={
              <span className="flex flex-wrap justify-center gap-2">
                {assignee !== ALL_ASSIGNEES ? (
                  <button className="admin-button" onClick={() => setAssignee(ALL_ASSIGNEES)} type="button">
                    {t('board.showAllAssignees')}
                  </button>
                ) : null}
                {typeFilter !== ALL_TYPES ? (
                  <button className="admin-button" onClick={() => setTypeFilter(ALL_TYPES)} type="button">
                    {t('boardTypeFilter.showAll')}
                  </button>
                ) : null}
              </span>
            }
            title={typeFilter !== ALL_TYPES ? t('boardTypeFilter.noCards') : t('board.noCardsForAssignee')}
          >
          {t('board.filteredEmptyDescription')}
          </EmptyState>
        ) : columns.length === 0 ? (
          <EmptyState
            action={canModifyProject ? (
              <Link
                className="admin-button admin-button-primary"
                to={`/projects/${projectId}/boards/${board.id}/settings?tab=columns`}
              >
                {t('board.addColumns')}
              </Link>
            ) : undefined}
            title={t('board.noColumns')}
          >
            {t('board.noColumnsDescription')}
          </EmptyState>
        ) : view === 'list' ? (
          <BoardListView
            board={board}
            epics={epics}
            filterKey={filterKey}
            key={board.id}
            onAddToEpic={chrome.isRestored || archived ? undefined : onAddToEpic}
            onOpenTask={onOpenTask}
            showArchived={showArchived}
            tasks={visibleTasks}
            ticketWork={ticketWork}
          />
        ) : (
          <KanbanBoard
            readOnly={!canModifyProject || chrome.isRestored || archived}
            boardId={board.id}
            managedSourceId={board.managedSourceId}
            filterKey={filterKey}
            columns={columns}
            key={board.id}
            onMoveTask={handleMove}
            orderedTasks={tasks}
            onOpenTask={onOpenTask}
            projectNameById={projectNameById}
            showArchived={showArchived}
            showProject={false}
            tasks={visibleTasks}
            ticketWork={ticketWork}
            view={view}
          />
        )}
      </div>
      </BoardEpicsProvider>
    </div>
  )
}
