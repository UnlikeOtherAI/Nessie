import type { TFunction } from 'i18next'

import type { ProjectDocumentsMenu } from '../../../components/shared/project-documents-menu'
import { projectBoardName } from '../../../facades/boards/board-name-presentation'
import { BoardIcon } from '../../../components/shared/BoardIcon'
import type { IconName } from '../../../components/primitives/icons'
import {
  sidebarBranch,
  type SidebarMenuChildren,
  type SidebarMenuItem,
  type SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import type { BoardRecord } from '../../../facades/boards/hooks'
import { projectSections, type ProjectSectionId } from '../../../navigation/project-sections'
import { ProjectDashboardsBranch } from './ProjectDashboardsBranch'
import { boardsExpansionId, dashboardsExpansionId, docsExpansionId } from './useProjectsMenuExpansion'

/** Which list a row belongs to, so Starred and Projects can show one project twice. */
export type ProjectListId = 'starred' | 'projects'

/**
 * Every section carries a mark, so the column reads as a list: a list where
 * only some rows have one is a list whose labels do not line up.
 */
export const PROJECT_SECTION_ICONS: Record<ProjectSectionId, IconName> = {
  architecture: 'ruler',
  backlog: 'checklist',
  board: 'columns',
  dashboards: 'pieChart',
  docs: 'book',
  insights: 'barChart',
  overview: 'gauge',
  settings: 'settings',
}

const SECTION_LABELS: Record<ProjectSectionId, string> = {
  architecture: 'projectSections.architecture',
  backlog: 'projectSections.backlog',
  board: 'projectSections.boards',
  dashboards: 'projectSections.dashboards',
  docs: 'projectSections.docs',
  insights: 'projectSections.insights',
  overview: 'projectSections.overview',
  settings: 'projectSections.settings',
}

export type ProjectSectionItemsInput = {
  /** The raw `?board=` value, resolved against this project's boards below. */
  activeBoardParam: string | null
  activeDashboardId?: string
  dashboardsExpanded: boolean
  assignedWorkCount: number
  boards: readonly BoardRecord[]
  /** The boards under Board are on screen. */
  boardsExpanded: boolean
  /** Where the read of the project's boards stands. */
  boardsState: 'loading' | 'failed' | 'ready'
  /** The "+" is offered only to somebody whose press the server would not refuse. */
  canModifyProject: boolean
  currentProjectId: string | undefined
  currentSectionId: string
  /**
   * The project's documents, while its Docs tab shows them in Tree view: the
   * tab then draws no tree of its own, and they are rows under Docs.
   */
  documents?: Pick<ProjectDocumentsMenu, 'children' | 'holdsSelection'>
  /** The documents under Docs are on screen. */
  documentsExpanded: boolean
  knowledgeCount: number
  listId: ProjectListId
  onCreateBoard: (projectId: string) => void
  onRetryBoards: () => void
  projectId: string
  /** Settings paths do not highlight a working board. */
  showBoardSelection: boolean
  t: { projects: TFunction<'projects'>; shell: TFunction<'shell'> }
}

/**
 * A project's sections as the rows under its row. Backlog and Insights belong
 * in the list when any board of the project runs sprints, which is why the
 * list is built from the boards.
 *
 * Board holds a list: its boards are tabs of the one board screen, so they
 * are rows under it rather than routes of their own — and while one of them is
 * selected, Board itself stays visible as the softer parent. Docs holds the
 * project's documents the same way, while its tab is in Tree view.
 */
export const projectSectionItems = ({
  activeBoardParam,
  activeDashboardId,
  dashboardsExpanded,
  assignedWorkCount,
  boards,
  boardsExpanded,
  boardsState,
  canModifyProject,
  currentProjectId,
  currentSectionId,
  documents,
  documentsExpanded,
  knowledgeCount,
  listId,
  onCreateBoard,
  onRetryBoards,
  projectId,
  showBoardSelection,
  t,
}: ProjectSectionItemsInput): SidebarMenuItem[] => {
  const isCurrentProject = currentProjectId === projectId
  const rowId = (name: string): string => `${listId}:${projectId}:${name}`
  // The board screen resolves an unknown or absent `?board=` to the project's
  // default board (`useTabParam`), so the row highlighted here has to agree.
  const defaultBoardId = boards.find((board) => board.isDefault)?.id ?? boards[0]?.id ?? null
  const activeBoardId = showBoardSelection
    ? boards.some((board) => board.id === activeBoardParam)
      ? activeBoardParam
      : defaultBoardId
    : null
  const workingBoardPath = `/projects/${projectId}/board`
  const labelled = (id: ProjectSectionId): string => {
    const count = id === 'board' ? assignedWorkCount : id === 'docs' ? knowledgeCount : 0
    const label = t.shell(SECTION_LABELS[id])
    return count > 0 ? t.shell('projectSections.withCount', { label, total: count }) : label
  }

  const boardRows = (boardSectionActive: boolean): SidebarMenuChildren => {
    if (boardsState === 'loading') {
      return { label: t.shell('projectSections.loadingBoards'), status: 'loading' }
    }
    if (boardsState === 'failed' && boards.length === 0) {
      return {
        message: t.shell('projectSections.loadError'),
        onRetry: onRetryBoards,
        retryLabel: t.shell('projectSections.retry'),
        status: 'error',
      }
    }
    if (boards.length === 0) {
      // The same quiet line every other empty section shows, where its board
      // rows would stand. The "+" on the Boards row beside it is the way in.
      return {
        items: [{ id: 'empty', kind: 'note', text: t.shell('projectSections.emptyBoards'), tone: 'quiet' }],
        status: 'ready',
      }
    }
    return {
      items: boards.map((board): SidebarMenuRow => {
        // `?board=` is how the board screen reads its selection
        // (`useTabParam`), and it drops the param for the default board so
        // the common URL stays clean.
        const to = board.isDefault
          ? workingBoardPath
          : `${workingBoardPath}?board=${encodeURIComponent(board.id)}`
        return {
          id: rowId(`board:${board.id}`),
          kind: 'row',
          label: projectBoardName(board, t.projects),
          leading: <BoardIcon iconEmoji={board.iconEmoji} />,
          prewarm: to,
          replace: isCurrentProject,
          selection: boardSectionActive && board.id === activeBoardId ? 'current' : undefined,
          to,
        }
      }),
      status: 'ready',
    }
  }

  return projectSections({ assignedWorkCount, knowledgeCount, projectId }).map(
    (section): SidebarMenuRow => {
      const isActive = isCurrentProject && section.id === currentSectionId
      // A project section is a tab, and a tab is never a history entry
      // (docs/navigation/overview.md §1, "Tab hosts"): switching sections
      // inside the project already on screen replaces the entry, so Back
      // leaves the project rather than walking its sections. Arriving from
      // outside the project is a real push.
      const row: SidebarMenuRow = {
        id: rowId(section.id),
        kind: 'row',
        label: labelled(section.id),
        leading: { icon: PROJECT_SECTION_ICONS[section.id] },
        prewarm: section.to,
        replace: isCurrentProject,
        selection: isActive ? 'current' : undefined,
        to: section.to,
      }
      if (section.id === 'docs' && documents) {
        return {
          ...row,
          children: documents.children,
          childrenDomId: `projects-nav-${listId}-${projectId}-docs`,
          expansion: {
            id: docsExpansionId(projectId),
            labels: {
              collapse: t.shell('projectSections.collapseDocs'),
              expand: t.shell('projectSections.expandDocs'),
            },
            mode: 'toggle',
            startsExpanded: true,
          },
          // A document of it on screen makes Docs the softer parent.
          selection: isActive
            ? (documentsExpanded && documents.holdsSelection ? 'ancestor' : 'current')
            : undefined,
        }
      }
      if (section.id === 'dashboards') {
        return {
          ...row,
          children: sidebarBranch(ProjectDashboardsBranch, { projectId }),
          childrenDomId: `projects-nav-${listId}-${projectId}-dashboards`,
          expansion: {
            id: dashboardsExpansionId(projectId),
            labels: {
              collapse: t.shell('projectSections.collapseDashboards'),
              expand: t.shell('projectSections.expandDashboards'),
            },
            mode: 'toggle',
            startsExpanded: true,
          },
          selection: isActive ? (activeDashboardId && dashboardsExpanded ? 'ancestor' : 'current') : undefined,
        }
      }
      if (section.id !== 'board') return row

      return {
        ...row,
        actions: canModifyProject
          ? [{
            icon: 'plus',
            id: 'new-board',
            label: t.shell('projectSections.newBoard'),
            onPress: () => onCreateBoard(projectId),
          }]
          : undefined,
        children: boardRows(isActive),
        childrenDomId: `projects-nav-${listId}-${projectId}-boards`,
        // Its own disclosure, remembered separately from the project's sections.
        expansion: {
          id: boardsExpansionId(projectId),
          labels: {
            collapse: t.shell('projectSections.collapseBoards'),
            expand: t.shell('projectSections.expandBoards'),
          },
          mode: 'toggle',
          startsExpanded: true,
        },
        selection: isActive
          ? (boardsExpanded && boards.length > 0 ? 'ancestor' : 'current')
          : undefined,
      }
    },
  )
}
