import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useCanModifyProject } from '../../facades/projects/administration'
import { useProjectBoards } from '../../facades/boards/hooks'
import { BoardIcon } from '../../components/features/projects/kanban/BoardIcon'
import { projectBoardName } from '../../components/features/projects/board-name-presentation'
import { prewarmRowHandlers, usePrewarm } from '../../navigation/prewarm'
import { BOARD_ICON, projectSections } from '../../navigation/project-sections'
import { sidebarAriaCurrent } from '../../components/shared/row-a11y'
import { SidebarEmptyNote } from './SidebarEmptyNote'
import { SidebarTreeChildren, SidebarTreeChevron, SidebarTreeLeading } from '../../components/primitives/SidebarTree'

/**
 * A subordinate row's glyph, at the size and dimness the channel `#` already
 * uses. `.admin-sb-item.active svg` lifts it to the readable foreground when
 * the row is selected, so nothing here has to know about selection.
 */
const rowIcon = (Icon: typeof BOARD_ICON) => (
  <Icon aria-hidden="true" className="h-4 w-4 flex-shrink-0 text-[color:var(--tx3)]" strokeWidth={1.8} />
)

/** Which list a row belongs to, so Starred and Projects can show one project twice. */
export type ProjectListId = 'starred' | 'projects'

type ProjectSectionRowsProps = {
  /** The raw `?board=` value, resolved against this project's boards below. */
  activeBoardParam: string | null
  assignedWorkCount: number
  boardsExpanded: boolean
  currentProjectId?: string
  currentSectionId: string
  knowledgeCount: number
  listId: ProjectListId
  onCreateBoard: (projectId: string) => void
  onToggleBoardsExpanded: (projectId: string) => void
  projectId: string
  showBoardSelection: boolean
}

/**
 * A project's sections as sidebar children. The boards read only happens for an
 * expanded project — that one query is what says whether the project runs
 * sprints, and so whether Backlog and Insights belong in the list.
 */
export const ProjectSectionRows = ({
  activeBoardParam,
  assignedWorkCount,
  boardsExpanded,
  currentProjectId,
  currentSectionId,
  knowledgeCount,
  listId,
  onCreateBoard,
  onToggleBoardsExpanded,
  projectId,
  showBoardSelection,
}: ProjectSectionRowsProps) => {
  const { t } = useTranslation('shell')
  const { t: tProjects } = useTranslation('projects')
  const prewarm = usePrewarm()
  const boardsQuery = useProjectBoards(projectId)
  const boards = boardsQuery.data ?? []
  const canModifyProject = useCanModifyProject(projectId)
  const isScrum = boards.some((board) => board.style === 'scrum')
  const isCurrentProject = currentProjectId === projectId
  const boardsId = `projects-nav-${listId}-${projectId}-boards`
  // The board screen resolves an unknown or absent `?board=` to the project's
  // default board (`useTabParam`), so the row highlighted here has to agree.
  const defaultBoardId = boards.find((board) => board.isDefault)?.id ?? boards[0]?.id ?? null
  const activeBoardId = showBoardSelection
    ? boards.some((board) => board.id === activeBoardParam)
      ? activeBoardParam
      : defaultBoardId
    : null
  const workingBoardPath = `/projects/${projectId}/board`
  const sectionLabels = {
    overview: t('projectSections.overview'),
    board: t('projectSections.boards'),
    backlog: t('projectSections.backlog'),
    insights: t('projectSections.insights'),
    docs: t('projectSections.docs'),
    dashboards: t('projectSections.dashboards'),
    executors: t('projectSections.executors'),
    settings: t('projectSections.settings'),
  }
  const labelledSection = (id: keyof typeof sectionLabels): string => {
    const count = id === 'board' ? assignedWorkCount : id === 'docs' ? knowledgeCount : 0
    const label = sectionLabels[id]
    return count > 0 ? t('projectSections.withCount', { label, total: count }) : label
  }

  return (
    <>
      {projectSections({ assignedWorkCount, isScrum, knowledgeCount, projectId }).map(
        (section) => {
          const isActive = isCurrentProject && section.id === currentSectionId
          // A project section is a tab, and a tab is never a history entry
          // (docs/navigation/overview.md §1, "Tab hosts"): switching sections
          // inside the project already on screen replaces the entry, so Back
          // leaves the project rather than walking its sections. Arriving from
          // outside the project is a real push.
          const rowProps = {
            replace: isCurrentProject,
            to: section.to,
            ...prewarmRowHandlers(prewarm, section.to),
          }

          if (section.id !== 'board') {
            return (
              <Link
                aria-current={sidebarAriaCurrent(isActive)}
                className={['admin-sb-item sidebar-child group', isActive ? 'active' : ''].join(' ')}
                key={`${listId}-${projectId}-${section.id}`}
                {...rowProps}
              >
                <SidebarTreeLeading>
                  <span aria-hidden="true" className="h-4 w-4" />
                </SidebarTreeLeading>
                {rowIcon(section.icon)}
                <span className="min-w-0 flex-1 truncate">{labelledSection(section.id)}</span>
              </Link>
            )
          }

          // Board is the one section that holds a list. Its boards are tabs of
          // the one board screen, so they are rows under it rather than routes
          // of their own — and while one of them is selected, Board itself
          // stays visible as the softer parent.
          return (
            <Fragment key={`${listId}-${projectId}-${section.id}`}>
              <div
                className={[
                  'admin-sb-item sidebar-child group',
                  isActive ? (boardsExpanded && boards.length > 0 ? 'active-parent' : 'active') : '',
                ].join(' ')}
              >
                <SidebarTreeLeading>
                  <button
                    aria-controls={boardsId}
                    aria-expanded={boardsExpanded}
                    aria-label={boardsExpanded ? t('projectSections.collapseBoards') : t('projectSections.expandBoards')}
                    className="admin-sidebar-more sidebar-project-disclosure flex-shrink-0"
                    onClick={(event) => {
                      event.stopPropagation()
                      onToggleBoardsExpanded(projectId)
                    }}
                    type="button"
                  >
                    <SidebarTreeChevron expanded={boardsExpanded} className="h-3 w-3" />
                  </button>
                </SidebarTreeLeading>
                <Link
                  aria-current={sidebarAriaCurrent(isActive && !boardsExpanded)}
                  className="sidebar-project-link"
                  {...rowProps}
                >
                  {rowIcon(section.icon)}
                  <span className="min-w-0 flex-1 truncate">{labelledSection(section.id)}</span>
                </Link>
                {canModifyProject ? (
                  <button
                    aria-label={t('projectSections.newBoard')}
                    className="admin-sidebar-more flex-shrink-0"
                    onClick={(event) => {
                      event.stopPropagation()
                      onCreateBoard(projectId)
                    }}
                    type="button"
                  >
                    +
                  </button>
                ) : null}
              </div>

              {boardsExpanded ? (
                <SidebarTreeChildren className="sidebar-project-children sidebar-project-board-tree" id={boardsId}>
                  {boardsQuery.isLoading ? (
                    <SidebarEmptyNote indent="grandchild">{t('projectSections.loadingBoards')}</SidebarEmptyNote>
                  ) : null}
                  {boardsQuery.isError && boards.length === 0 ? (
                    <div
                      className="admin-sb-item admin-sb-empty sidebar-grandchild flex items-center gap-2"
                      role="alert"
                    >
                      <span className="min-w-0 flex-1">{t('projectSections.loadError')}</span>
                      <button
                        className="font-medium text-[color:var(--accent)] hover:underline"
                        onClick={() => void boardsQuery.refetch()}
                        type="button"
                      >
                        {t('projectSections.retry')}
                      </button>
                    </div>
                  ) : null}
                  {!boardsQuery.isLoading && !boardsQuery.isError && boards.length === 0 ? (
                    // The same quiet line every other empty sidebar section
                    // shows, on the grid its board rows would stand on. The
                    // "+" on the Boards row beside it is the way in.
                    <SidebarEmptyNote indent="grandchild">{t('projectSections.emptyBoards')}</SidebarEmptyNote>
                  ) : null}
                  {boards.map((board) => {
                    const isActiveBoard = isActive && board.id === activeBoardId
                    // `?board=` is how the board screen reads its selection
                    // (`useTabParam`), and it drops the param for the default
                    // board so the common URL stays clean.
                    const to = board.isDefault
                      ? workingBoardPath
                      : `${workingBoardPath}?board=${encodeURIComponent(board.id)}`
                    return (
                      <Link
                        aria-current={sidebarAriaCurrent(isActiveBoard)}
                        className={[
                          'admin-sb-item sidebar-grandchild group',
                          isActiveBoard ? 'active' : '',
                        ].join(' ')}
                        key={`${listId}-${projectId}-board-${board.id}`}
                        replace={isCurrentProject}
                        to={to}
                        {...prewarmRowHandlers(prewarm, to)}
                      >
                        <SidebarTreeLeading>
                          <span aria-hidden="true" className="h-4 w-4" />
                        </SidebarTreeLeading>
                        <BoardIcon
                          className="text-[color:var(--tx3)]"
                          iconEmoji={board.iconEmoji}
                        />
                        <span className="min-w-0 flex-1 truncate">{projectBoardName(board, tProjects)}</span>
                      </Link>
                    )
                  })}
                </SidebarTreeChildren>
              ) : null}
            </Fragment>
          )
        },
      )}
    </>
  )
}
