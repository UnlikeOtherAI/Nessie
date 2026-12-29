import { useOpenRoute } from '../../navigation/useOpenRoute'
import { Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router-dom'
import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { projectBoardName } from '../../facades/boards/board-name-presentation'
import { ProjectPageHeader } from '../../components/features/projects/ProjectPageHeader'
import { Skeleton } from '../../components/primitives/Skeleton'
import type {
  PageHeaderAction,
  PageHeaderMenuItem,
} from '../../components/shared/ResponsivePageHeader'
import { useProjectBoards } from '../../facades/boards/hooks'
import { BoardSwitcher } from '../../components/features/projects/kanban/BoardSwitcher'
import { BoardAssigneeFilter } from '../../components/features/projects/kanban/BoardAssigneeFilter'
import { useTicketLink } from '../../components/features/projects/kanban/useTicketLink'
import { useProjectBoardSourceMenu } from './useProjectBoardSourceMenu'
import { boardTypeFilterAction } from './board-type-filter-action'
import { useBoardChrome } from './useBoardChrome'
import { useArchivedTicketBoard } from './useArchivedTicketBoard'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { useTabParam } from '../../navigation/useTabParam'
import { useRedirect } from '../../navigation/redirect'
import { projectSectionIdFromPathname, projectSettingsPath } from '../../navigation/project-sections'
import { useProjects } from '../../facades/projects/hooks'
import { useCanModifyProject } from '../../facades/projects/administration'
import { useArchiveDoneTasks, usePresentedTask } from '../../facades/tasks/hooks'
import { Notice } from '../../components/primitives/Notice'
import { QueryState } from '../../components/shared/QueryState'
import { useToasts } from '../../providers/ToastProvider'

const ProjectDashboard = lazyDoorway(() =>
  import('../../components/features/projects/ProjectDashboard').then((m) => m.ProjectDashboard))
const TaskDialog = lazyDoorway(() =>
  import('../../components/features/projects/kanban/TaskDialog').then((m) => m.TaskDialog))
const ProjectBacklogTab = lazyDoorway(() => import('./ProjectBacklogTab').then((m) => m.ProjectBacklogTab))
const ProjectBoardTab = lazyDoorway(() => import('./ProjectBoardTab').then((m) => m.ProjectBoardTab))
const ProjectDocsTab = lazyDoorway(() => import('./ProjectDocsTab').then((m) => m.ProjectDocsTab))
const ProjectInsightsTab = lazyDoorway(() => import('./ProjectInsightsTab').then((m) => m.ProjectInsightsTab))
const ProjectDashboardsTab = lazyDoorway(() => import('./ProjectDashboardsTab').then((m) => m.ProjectDashboardsTab))
const ProjectArchitecture = lazyDoorway(() => import('./ProjectArchitecture').then((m) => m.ProjectArchitecture))
const ProjectSettingsPage = lazyDoorway(() => import('./ProjectSettingsPage').then((m) => m.ProjectSettingsPage))

const tabFallback = <Skeleton className="p-6" variant="detail" />

export const ProjectView = () => {
  const { t } = useTranslation('projects')
  const { t: shell } = useTranslation('shell')
  const { projectId } = useParams<{ projectId: string }>()
  const location = useLocation()
  const navigate = useOpenRoute()
  const redirect = useRedirect()
  const { data: projects = [] } = useProjects()
  const canAdminister = useCanModifyProject(projectId ?? null)
  const boardsQuery = useProjectBoards(projectId)
  // A previous project's boards are useful only while that project remains on
  // screen. Once the route changes, hold the destination in its loading state
  // rather than rendering the prior project's authorized board under this URL.
  const hasCurrentBoards = !boardsQuery.isPlaceholderData
  const boards = hasCurrentBoards ? boardsQuery.data ?? [] : []
  // No pinned sidebar on the single column, so the board strip stays there —
  // see `BoardSwitcher`. Read above the `projectId` guard: it is a hook.
  const singleColumn = usePhoneLayout()

  // Which board is on screen. A tab, so it rides in `?board=` written with
  // `replace`; an unknown or absent value reads as the project's default
  // board, so a stale bookmark degrades to the board the project opens on.
  // The boards themselves are chosen in the Projects sidebar, under this
  // project's Board section — the header carries no strip, because the sidebar
  // already draws every board and two doorways to the same choice only made
  // the reader guess which one moved them. The single-column layout is the
  // exception: it has no pinned sidebar, and the board screen's leading
  // doorway is Back, so there the strip is the only doorway there is.
  const defaultBoardId = boards.find((item) => item.isDefault)?.id ?? boards[0]?.id ?? ''
  const boardIds: string[] = boards.map((item) => item.id)
  const [activeBoardId, selectBoard] = useTabParam('board', boardIds, defaultBoardId)
  const board = boards.find((item) => item.id === activeBoardId) ?? null
  // A ticket detail is persistent route state: unlike a one-shot focus or
  // connect request, it remains addressable until the reader closes it.
  const requestedTaskId = new URLSearchParams(location.search).get('task')
  const taskQuery = usePresentedTask(requestedTaskId ?? undefined)
  // Start the dialog module alongside the entitled read, including a direct link.
  useEffect(() => {
    if (requestedTaskId) TaskDialog.preload()
  }, [requestedTaskId])
  // Only a successful response for this exact URL may drive navigation. The
  // cache can retain data while a refetch is rejected, but access never does.
  const requestedTask = !taskQuery.isError && requestedTaskId === taskQuery.data?.id
    ? taskQuery.data
    : null
  const taskIsInProject = requestedTask?.projectId === projectId
  // Board placement is an entitled server projection. In particular, an
  // explicit board that has gone away is unresolved rather than a reason to
  // put the ticket in this project's default board.
  const taskPlacement = taskIsInProject ? requestedTask?.boardPlacement : null
  const taskBoard = taskPlacement
    ? boards.find((item) => item.id === taskPlacement.boardId) ?? null
    : null
  const archive = useArchivedTicketBoard(
    projectId,
    !taskBoard && hasCurrentBoards && boardsQuery.isSuccess && !boardsQuery.isFetching && !taskQuery.isFetching
      ? taskPlacement?.boardId : undefined,
    requestedTask?.id,
  )
  const taskColumnId = requestedTask?.boardPlacement?.columnId
  const taskReadDenied = taskQuery.error instanceof ApiClientError
    && (taskQuery.error.status === 403 || taskQuery.error.status === 404)
  const taskUnavailable = Boolean(
    requestedTaskId
    && (taskReadDenied || (requestedTask !== null && !taskIsInProject && !requestedTask.projectId)),
  )
  const taskReadFailed = Boolean(requestedTaskId && taskQuery.isError && !taskReadDenied)
  const taskBoardUnavailable = Boolean(
    requestedTaskId
    && taskIsInProject
    && requestedTask
    && !taskQuery.isFetching && !boardsQuery.isFetching && !archive.opening
    && (!requestedTask.boardPlacement || (!taskBoard && hasCurrentBoards && !boardsQuery.isLoading)),
  )

  const project = projects.find((p) => p.id === projectId)
  const ticketLink = useTicketLink(projectId)
  // Losing a board must never turn an open draft into a default-board create.
  const [creating, setCreating] = useState<{ boardId: string; epicId?: string } | null>(null)
  const writableBoard = canAdminister && board && !board.archivedAt && !board.managedSourceId ? board : null
  const startTicket = writableBoard
    ? (epicId?: string) => setCreating({ boardId: writableBoard.id, epicId }) : undefined
  // Which section of the project is on screen, computed above the hooks that
  // depend on it. A project's sections are chosen in the Projects sidebar,
  // which draws them as the project's subpages (`navigation/project-sections.ts`).
  // The header carries no section dropdown: two doorways to the same seven
  // routes only made the reader guess which one moved them.
  const tab = projectSectionIdFromPathname(location.pathname)
  // A board is on screen: the only section whose header is the board's own.
  const onBoard = tab === 'board'
  // Read here as well as in `ProjectBoardTab` — one URL and one query cache
  // behind both, so the header's controls and the board they steer cannot
  // disagree. Above the `projectId` guard with every other hook.
  const chrome = useBoardChrome(onBoard ? projectId : undefined, onBoard ? board?.id : undefined, canAdminister)
  const syncItems = useProjectBoardSourceMenu({ active: onBoard, boardId: board?.id, canAdminister, projectId })
  const archiveDone = useArchiveDoneTasks()
  const { pushToast } = useToasts()

  // A card message says only which ticket it refers to. Its live record is the
  // authority for the board, so an old message cannot return somebody to the
  // board the ticket used to occupy.
  useEffect(() => {
    if (!requestedTask) return
    if (requestedTask.projectId && requestedTask.projectId !== projectId) {
      redirect(
        `/projects/${requestedTask.projectId}/board?task=${encodeURIComponent(requestedTask.id)}`,
        { state: location.state },
      )
      return
    }
    if (!taskIsInProject || !taskBoard || activeBoardId === taskBoard.id) return
    selectBoard(taskBoard.id)
  }, [activeBoardId, location.state, projectId, redirect, requestedTask, selectBoard, taskBoard, taskIsInProject])

  // `projectId` only goes missing on a malformed URL, and the guard sits below
  // every hook so the hook order never depends on it (rules-of-hooks). The
  // queries above already no-op on an undefined id.
  if (!projectId) return null

  const openTask = (task: { id: string }) => {
    const { to, state } = ticketLink(task.id)
    void navigate(to, { state })
  }

  const closeTaskDetail = () => {
    const params = new URLSearchParams(location.search)
    params.delete('task')
    params.delete('taskTab')
    void navigate(
      { pathname: location.pathname, search: params.size > 0 ? `?${params.toString()}` : '' },
      // Synchronous, not the router's default transition: a doorway inside
      // the ticket (Labels' *Manage labels…*) closes it and then pushes a
      // nested screen in the same click. The board stays mounted beneath that
      // screen with the location it had when the push landed, so the close
      // has to commit first or the retained board keeps `?task` — and the
      // dialog, portalled out of the inert layer, stays over the new page.
      { flushSync: true, replace: true, state: location.state },
    )
  }

  const retryTaskDetail = () => {
    archive.retry()
    void boardsQuery.refetch()
    void taskQuery.refetch()
  }
  const boardsFailedWithContent = Boolean(boardsQuery.isError && hasCurrentBoards && boardsQuery.data)

  // Tucking completed work into Archived without cancelling it: the ticket
  // keeps its Done status and only moves out of the Done column, back into
  // view through Show archived — which is why these rows sit directly under
  // that switch, as one group. Scoped to the board on screen — a board owns
  // its tickets, so this must not reach the completed work of a sibling
  // board — and offered only where the board has a Done column to empty.
  const archiveItems: PageHeaderMenuItem[] = canAdminister && board
    && board.columns.some((column) => column.category === 'done')
    ? [
        { days: null, icon: 'packageCheck' as const, id: 'archive-all-done', label: t('board.archiveAllDone') },
        { days: 7, icon: 'calendarClock' as const, id: 'archive-done-week', label: t('board.archiveOlderThanWeek') },
      ].map(({ days, icon, id, label }): PageHeaderMenuItem => ({
        disabled: archiveDone.isPending,
        id,
        label,
        onSelect: () =>
          archiveDone.mutate(
            { boardId: board.id, olderThanDays: days, projectId },
            {
              onError: (cause) =>
                pushToast({ body: formErrorMessage(cause, t('board.archiveCompleted')), title: label }),
            },
          ),
        icon: icon,
        title: t('board.archiveDoneHelp'),
      }))
    : []

  // The board's whole chrome is one row: the assignee filter, everything the
  // board can be configured to show, and New task. What used to be a second
  // toolbar beneath the header — a view strip, the filter and a collapsible
  // Archived drawer — is either here or, for Archived, a column of the board
  // itself, so the only thing under the header's rule is the board.
  const boardActions = (openMembers: () => void): PageHeaderAction[] => [
    // Which kind of ticket is on screen — "show me the bugs" — beside whose.
    // Drawn only when the board has a type to filter by; a menu, so it folds
    // into More on a phone rather than squeezing the board's name.
    ...(chrome.types.length > 0
      ? [boardTypeFilterAction({
          onChange: chrome.setTypeFilter,
          onManage: canAdminister && board
            ? () => void navigate(`/projects/${projectId}/boards/${board.id}/settings?tab=types`)
            : null,
          t,
          types: chrome.types,
          value: chrome.typeFilter,
        })]
      : []),
    {
      id: 'board-assignee',
      kind: 'custom',
      // Whose cards are on screen is the state the board is read through, and
      // a menu row cannot stand in for a picker with avatars and a search.
      label: t('board.assigneeFilter.label'),
      collapse: 'never',
      priority: 90,
      render: () => (
        <BoardAssigneeFilter
          compact={singleColumn}
          currentUserId={chrome.currentUserId}
          onChange={chrome.setAssignee}
          people={chrome.people}
          remote={chrome.remote}
          value={chrome.assignee}
        />
      ),
    },
    {
      id: 'board-configure',
      items: [
        ...syncItems,
        ...(syncItems.length > 0
          ? [{ id: 'sync-separator', kind: 'separator' } as const]
          : []),
        {
          checked: chrome.view === 'cards',
          icon: 'dashboard' as const,
          id: 'view-cards',
          label: t('boardView.cards'),
          onSelect: () => chrome.setView('cards'),
        },
        {
          checked: chrome.view === 'lines',
          icon: 'rows' as const,
          id: 'view-lines',
          label: t('boardView.lines'),
          onSelect: () => chrome.setView('lines'),
          title: t('boardView.linesHelp'),
        },
        {
          checked: chrome.view === 'list',
          icon: 'listTree' as const,
          id: 'view-list',
          label: t('boardView.list'),
          onSelect: () => chrome.setView('list'),
          title: t('boardView.listHelp'),
        },
        { id: 'view-separator', kind: 'separator' } as const,
        {
          checkbox: true,
          checked: chrome.showArchived,
          icon: 'archive' as const,
          id: 'show-archived',
          label: t('boardView.showArchived'),
          onSelect: () => chrome.setShowArchived(!chrome.showArchived),
          title: t('boardView.showArchivedHelp'),
        },
        ...archiveItems,
        { id: 'archive-separator', kind: 'separator' } as const,
        ...(project
          ? [
              {
                icon: 'users' as const,
                id: 'project-members',
                label: t('boardView.members', { count: project.memberCount }),
                onSelect: openMembers,
              },
            ]
          : []),
        ...(board && !canAdminister ? [{ id: 'share-board', icon: 'settings' as const,
          label: t('boardSharing.title'), onSelect: () => void navigate(`/projects/${projectId}/boards/${board.id}/settings?tab=sharing`) }] : []),
        // The doorways to board administration, from the screen a person is
        // standing on when they want them — not only from Settings › Boards,
        // which is where New board opens its dialog.
        ...(canAdminister
          ? [
              {
                 icon: 'settings' as const,
                id: 'edit-columns',
                label: t('boardView.settings'),
                onSelect: () =>
                  void navigate(
                    board
                      ? `/projects/${projectId}/boards/${board.id}/settings`
                      : projectSettingsPath(projectId, 'boards'),
                  ),
              },
              { id: 'board-admin-separator', kind: 'separator' } as const,
              {
                 icon: 'plus' as const,
                id: 'new-board',
                label: t('boardView.newBoard'),
                onSelect: () => void navigate(`${projectSettingsPath(projectId, 'boards')}&create=board`),
              },
            ]
          : []),
        // The cap is on the board read, so it bounds what any filter can
        // possibly match — a footnote here says so before somebody reads an
        // empty column as "nobody is working on this", without costing the
        // board a row of its own.
        ...(chrome.tasksQuery.data?.truncated
          ? [{
              id: 'board-truncated',
              kind: 'note',
              label: t('boardView.truncated'),
            } as const]
          : []),
      ],
      kind: 'menu',
      // Not "Board": the title already names this board, so a second "Board"
      // here would name no decision.
      label: t('boardView.configure'),
      priority: 60,
      title: t('boardView.configureHelp'),
    },
    {
      id: 'new-task',
      label: t('boardView.newTask'),
      onSelect: () => startTicket?.(),
      primary: true,
      priority: 100,
    },
  ]

  // A review draws its own header, because its help stands beside the whole page.
  if (tab === 'architecture') {
    return (
      <section className="flex h-full min-h-0 flex-col">
        <div className="min-h-0 flex-1">
          <Suspense fallback={tabFallback}><ProjectArchitecture projectId={projectId} /></Suspense>
        </div>
        {project?.archivedAt ? <Notice size="sm" tone="info">{shell('projects.archiveNotice')}</Notice> : null}
      </section>
    )
  }

  return (
    // Overview is navigational, so the whole screen — header included — takes
    // the menus' colour; every other section is a work surface and keeps the
    // white one. See `.admin-nav-surface` in `styles.css`.
    <section
      className={[
        tab === 'overview' ? 'admin-nav-surface' : '',
        'flex h-full min-h-0 flex-col',
      ].join(' ')}
    >
      <ProjectPageHeader
        actions={onBoard ? openMembers => boardActions(openMembers)
          .filter(action => action.id !== 'new-task' || writableBoard !== null) : []}
        membersAction={!onBoard}
        project={project}
        tabs={
          onBoard && singleColumn ? (
            <BoardSwitcher
              activeBoardId={activeBoardId}
              boards={boards}
              onSelect={selectBoard}
            />
          ) : undefined
        }
        // The board names itself. The project is one row up in the sidebar and
        // one press back on a phone, and repeating it here cost the row that
        // used to carry the board's own name as a subtitle.
        title={onBoard && board ? projectBoardName(board, t) : undefined}
      />

      <div className="min-h-0 flex-1">
        <Suspense fallback={tabFallback}>
        {tab === 'settings' ? (
          <ProjectSettingsPage projectId={projectId} />
        ) : tab === 'docs' ? (
          <ProjectDocsTab projectId={projectId} />
        ) : tab === 'backlog' ? (
          <ProjectBacklogTab projectId={projectId} />
        ) : tab === 'insights' ? (
          <ProjectInsightsTab projectId={projectId} />
        ) : tab === 'dashboards' ? (
          <ProjectDashboardsTab projectId={projectId} />
        ) : tab === 'overview' ? (
          <ProjectDashboard projectId={projectId} />
        ) : (
          <QueryState
            emptyLabel={t('boardView.noBoards')}
            errorLabel={t('boardDirectory.error')}
            isEmpty={boards.length === 0}
            loadingLabel={t('boardDirectory.loading')}
            query={{
              isError: boardsQuery.isError && !boardsFailedWithContent,
              isLoading: boardsQuery.isLoading || !hasCurrentBoards,
              refetch: boardsQuery.refetch,
            }}
          >
            {() => (
              <>
                {boardsFailedWithContent ? (
                  <Notice className="m-4" role="alert" size="sm" tone="danger">
                    {t('boardView.refreshFailed')}
                    <button className="ml-2 underline" onClick={() => void boardsQuery.refetch()} type="button">
                      {t('board.retry')}
                    </button>
                  </Notice>
                ) : null}
                <ProjectBoardTab
                  canModifyProject={canAdminister}
                  board={board}
                  onAddToEpic={startTicket}
                  onOpenTask={openTask}
                  projectId={projectId}
                />
              </>
            )}
          </QueryState>
        )}
        </Suspense>
      </div>
      {project?.archivedAt ? <Notice size="sm" tone="info">{shell('projects.archiveNotice')}</Notice> : null}
      {taskUnavailable ? (
        <Notice className="m-4" role="alert" size="sm" tone="danger">
          {t('boardView.ticketUnavailable')}
          <button className="ml-2 underline" onClick={closeTaskDetail} type="button">
            {t('boardView.closeTicket')}
          </button>
        </Notice>
      ) : null}
      {taskReadFailed ? (
        <Notice className="m-4" role="alert" size="sm" tone="danger">
          {t('boardView.ticketLoadFailed')}
          <button className="ml-2 underline" onClick={retryTaskDetail} type="button">
            {t('board.retry')}
          </button>
        </Notice>
      ) : null}
      {taskBoardUnavailable ? (
        <Notice className="m-4" role="alert" size="sm" tone="danger">
          {t('boardView.ticketBoardUnavailable')}
          <button className="ml-2 underline" onClick={retryTaskDetail} type="button">
            {t('board.retry')}
          </button>
          <button className="ml-2 underline" onClick={closeTaskDetail} type="button">
            {t('boardView.closeTicket')}
          </button>
        </Notice>
      ) : null}
      {(taskIsInProject ? taskBoard : onBoard && creating && creating.boardId === writableBoard?.id) ? (
        <Suspense fallback={null}>
          <TaskDialog
            boardId={taskIsInProject ? taskBoard?.id : creating?.boardId}
            onClose={taskIsInProject ? closeTaskDetail : () => setCreating(null)}
            open
            parentTaskId={taskIsInProject ? undefined : creating?.epicId}
            projectId={projectId}
            readOnly={taskIsInProject && requestedTask?.viewerCanEdit === false}
            task={taskIsInProject ? requestedTask : null}
            detailQuery={taskIsInProject ? taskQuery : undefined}
            taskColumnId={taskIsInProject ? taskColumnId : undefined}
          />
        </Suspense>
      ) : null}
    </section>
  )
}
