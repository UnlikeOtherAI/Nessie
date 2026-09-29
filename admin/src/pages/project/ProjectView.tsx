import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, CalendarClock, LayoutGrid, ListTree, PackageCheck, Plus, Rows3, Settings, UsersRound } from 'lucide-react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { ApiClientError } from '@nessie/client-core'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { ProjectDashboard } from '../../components/features/projects/ProjectDashboard'
import { projectBoardName } from '../../components/features/projects/board-name-presentation'
import { ProjectPageHeader } from '../../components/features/projects/ProjectPageHeader'
import { TaskDialog } from '../../components/features/projects/kanban/TaskDialog'
import type {
  PageHeaderAction,
  PageHeaderMenuItem,
} from '../../components/shared/ResponsivePageHeader'
import { useProjectBoards } from '../../facades/boards/hooks'
import { BoardSwitcher } from '../../components/features/projects/kanban/BoardSwitcher'
import { BoardAssigneeFilter } from '../../components/features/projects/kanban/BoardAssigneeFilter'
import { BoardTypeFilter } from '../../components/features/projects/kanban/BoardTypeFilter'
import {
  isSourceSyncing,
  useProjectSources,
  useSourceAction,
} from '../../facades/board-sources/hooks'
import { SOURCE_HEALTH, sourceStatusDetail } from '../../facades/board-sources/health'
import { useBoardChrome } from './useBoardChrome'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { useTabParam } from '../../navigation/useTabParam'
import { useRedirect } from '../../navigation/redirect'
import { projectSectionIdFromPathname, projectSettingsPath } from '../../navigation/project-sections'
import { useIterations } from '../../facades/iterations/hooks'
import { useProjects } from '../../facades/projects/hooks'
import { useCanModifyProject } from '../../facades/projects/administration'
import { useArchiveDoneTasks, usePresentedTask } from '../../facades/tasks/hooks'
import { Notice } from '../../components/primitives/Notice'
import { QueryState } from '../../components/shared/QueryState'
import { useToasts } from '../../providers/ToastProvider'
import { ProjectBacklogTab } from './ProjectBacklogTab'
import { ProjectBoardTab } from './ProjectBoardTab'
import { ProjectDocsTab } from './ProjectDocsTab'
import { ProjectInsightsTab } from './ProjectInsightsTab'
import { ProjectDashboardsTab } from './ProjectDashboardsTab'
import { ProjectSettingsPage } from './ProjectSettingsPage'

export const ProjectView = () => {
  const { t } = useTranslation('projects')
  const { projectId } = useParams<{ projectId: string }>()
  const location = useLocation()
  const navigate = useNavigate()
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
    && (!requestedTask.boardPlacement || (!taskBoard && hasCurrentBoards && !boardsQuery.isLoading)),
  )

  const project = projects.find((p) => p.id === projectId)
  // Backlog and Insights are project-level, so they appear when *any* board of
  // this project runs sprints — not only when the one on screen does.
  const isScrum = boards.some((item) => item.style === 'scrum')
  const { data: iterations = [] } = useIterations(isScrum ? projectId : undefined)
  const activeIteration = iterations.find((iteration) => iteration.status === 'active')
  const [taskDialogOpen, setTaskDialogOpen] = useState(false)
  // The List view's `+` on an epic: the create dialog with that epic preset.
  const [addToEpicId, setAddToEpicId] = useState<string | null>(null)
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
  const chrome = useBoardChrome(onBoard ? projectId : undefined, onBoard ? board?.id : undefined)
  // The Configure menu's sync rows read the same source list the board used
  // to draw its status strip from — one query key, one fetch, one cache
  // entry, so the menu and the board can never disagree about freshness.
  // Only the board section asks: no other tab has a sync row to answer for.
  const { data: boardSources = [] } = useProjectSources(onBoard ? projectId : undefined, board?.id)
  const sourceAction = useSourceAction(projectId ?? '')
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
    const params = new URLSearchParams(location.search)
    params.set('task', task.id)
    void navigate(
      { pathname: location.pathname, search: `?${params.toString()}` },
      { state: location.state },
    )
  }

  const closeTaskDetail = () => {
    const params = new URLSearchParams(location.search)
    params.delete('task')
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
    void boardsQuery.refetch()
    void taskQuery.refetch()
  }
  const boardsFailedWithContent = Boolean(boardsQuery.isError && hasCurrentBoards && boardsQuery.data)

  // The sync block is the menu's first rows on a remote board: "is what I am
  // looking at current?" is the question a person answers immediately before
  // dragging a card, so the answer and its remedy stay one press from the
  // board (docs/standards/capability-health-alerts.md). The row's detail
  // carries the freshness sentence the retired status strip used to paint on
  // the board itself.
  const syncItems: PageHeaderMenuItem[] = boardSources.flatMap((source): PageHeaderMenuItem[] => {
    const detail = sourceStatusDetail(source)
    // No press may promise an action the server would refuse: somebody who
    // cannot administer the project still reads the freshness, as a
    // footnote rather than a button.
    if (!canAdminister) {
      return [{ id: `source-${source.id}`, kind: 'note', label: detail }]
    }
    const remedy = SOURCE_HEALTH[source.healthState].remedy
    const syncing = isSourceSyncing(source) || sourceAction.isPending
    return [{
      detail,
      disabled: syncing,
      id: `source-${source.id}`,
      label: syncing
        ? t('boardView.syncing')
        : boardSources.length === 1 ? t('boardView.sync') : t('boardView.syncNamed', { name: source.name }),
      onSelect: () => {
        // A source whose health names a remedy cannot be fixed by syncing:
        // the row is the doorway to the remedy instead.
        if (remedy) {
          void navigate(`${projectSettingsPath(projectId, 'sources')}&source=${source.id}`)
          return
        }
        sourceAction.mutate(
          { id: source.id, action: 'sync' },
          {
            // A press that changed nothing has to say so: the freshness line
            // reads the same either way, so silence here is indistinguishable
            // from a sync that has not started.
            onError: (cause) =>
              pushToast({
                body: formErrorMessage(cause, t('boardView.syncStartFailed')),
                title: t('boardView.syncFailedNamed', { name: source.name }),
              }),
          },
        )
      },
    }]
  })

  // Tucking completed work into Archived without cancelling it. Scoped to the
  // board on screen — a board owns its tickets, so this must not reach the
  // completed work of a sibling board — and offered only where the board has a
  // Done column to empty.
  const archiveItems: PageHeaderMenuItem[] = board && board.columns.some((column) => column.category === 'done')
    ? [
        { id: 'archive-separator', kind: 'separator' },
        ...[
          { days: null, icon: PackageCheck, id: 'archive-all-done', label: t('board.archiveAllDone') },
          { days: 7, icon: CalendarClock, id: 'archive-done-week', label: t('board.archiveOlderThanWeek') },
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
          outlineIcon: icon,
        })),
      ]
    : []

  // The board's whole chrome is one row: the assignee filter, everything the
  // board can be configured to show, and New task. What used to be a second
  // toolbar beneath the header — a view strip, the filter and a collapsible
  // Archived drawer — is either here or, for Archived, a column of the board
  // itself, so the only thing under the header's rule is the board.
  const boardActions = (openMembers: () => void): PageHeaderAction[] => [
    // Which kind of ticket is on screen — "show me the bugs" — beside whose.
    // Drawn only when the board has a type to filter by.
    ...(chrome.types.length > 0
      ? [{
          id: 'board-type',
          kind: 'custom',
          label: t('boardTypeFilter.label'),
          pinned: true,
          priority: 85,
          render: () => (
            <BoardTypeFilter
              compact={singleColumn}
              manageHref={board ? `/projects/${projectId}/boards/${board.id}/settings?tab=types` : null}
              onChange={chrome.setTypeFilter}
              types={chrome.types}
              value={chrome.typeFilter}
            />
          ),
        } satisfies PageHeaderAction]
      : []),
    {
      id: 'board-assignee',
      kind: 'custom',
      // Whose cards are on screen is the state the board is read through, and
      // a menu row cannot stand in for a picker with avatars and a search.
      label: t('board.assigneeFilter.label'),
      pinned: true,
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
          outlineIcon: LayoutGrid,
          id: 'view-cards',
          label: t('boardView.cards'),
          onSelect: () => chrome.setView('cards'),
        },
        {
          checked: chrome.view === 'lines',
          outlineIcon: Rows3,
          id: 'view-lines',
          label: t('boardView.lines'),
          onSelect: () => chrome.setView('lines'),
          title: t('boardView.linesHelp'),
        },
        {
          checked: chrome.view === 'list',
          outlineIcon: ListTree,
          id: 'view-list',
          label: t('boardView.list'),
          onSelect: () => chrome.setView('list'),
          title: t('boardView.listHelp'),
        },
        { id: 'view-separator', kind: 'separator' } as const,
        {
          checkbox: true,
          checked: chrome.showArchived,
          outlineIcon: Archive,
          id: 'show-archived',
          label: t('boardView.showArchived'),
          onSelect: () => chrome.setShowArchived(!chrome.showArchived),
          title: t('boardView.showArchivedHelp'),
        },
        ...(project
          ? [
              {
                outlineIcon: UsersRound,
                id: 'project-members',
                label: t('boardView.members', { count: project.memberCount }),
                onSelect: openMembers,
              },
            ]
          : []),
        // The doorways to board administration, from the screen a person is
        // standing on when they want them — not only from Settings › Boards,
        // which is where New board opens its dialog.
        ...(canAdminister
          ? [
              {
                 outlineIcon: Settings,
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
                 outlineIcon: Plus,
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
        ...archiveItems,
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
      onSelect: () => setTaskDialogOpen(true),
      primary: true,
      priority: 100,
    },
  ]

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
        actions={onBoard ? boardActions : []}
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
                  board={board}
                  onAddToEpic={board && !board.archivedAt ? setAddToEpicId : undefined}
                  onOpenTask={openTask}
                  projectId={projectId}
                />
              </>
            )}
          </QueryState>
        )}
      </div>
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
      <TaskDialog
        boardId={taskIsInProject ? taskBoard?.id : board?.id}
        iterationId={(taskIsInProject ? taskBoard : board)?.style === 'scrum' ? activeIteration?.id : undefined}
        onClose={taskIsInProject ? closeTaskDetail : () => {
          setTaskDialogOpen(false)
          setAddToEpicId(null)
        }}
        open={taskDialogOpen || addToEpicId !== null || Boolean(taskIsInProject && taskBoard)}
        parentTaskId={taskIsInProject ? undefined : addToEpicId ?? undefined}
        projectId={projectId}
        task={taskIsInProject ? requestedTask : null}
        taskColumnId={taskIsInProject ? taskColumnId : undefined}
      />
    </section>
  )
}
