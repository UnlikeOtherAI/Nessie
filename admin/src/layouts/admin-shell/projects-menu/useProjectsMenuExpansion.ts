import { useCallback, useEffect, useMemo, useState } from 'react'

import type { ProjectDocumentsMenu } from '../../../components/features/knowledge/finder/project-documents-menu'
import { pageExpansionId } from '../../../components/features/knowledge/finder/useDocumentsTreeExpansion'
import { groupExpansionId, type SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import type { ProjectRecord } from '../../../lib/api-client'
import { getCookie, setCookie } from '../../../lib/storage'
import {
  parseExpandedProjectIds,
  retainExpandedProjectIds,
  serializeExpandedProjectIds,
} from '../projects-nav-expansion'

// Every open/closed state of this menu is remembered, so the tree a person
// left behind is the tree they come back to: Starred's fold through the
// shell's `starredCollapsed`, and these four id sets — which projects have
// their sections open, and which have the boards inside Board, dashboards inside Dashboards, or the
// documents inside Docs, *closed*. The Projects title does not fold, so it
// has nothing to remember. The folders among a project's documents are its
// Docs tab's to remember (`project-documents-menu.ts`), while it is on screen.
//
// The two default opposite ways round on purpose. A project's sections are
// closed until asked for, but its boards are open: this list is the only
// doorway to a board that is not the project's default — the project header
// carries no board strip — so a project whose second board nobody can see is
// a board nobody can reach (AGENTS.md → "Rule zero").
const EXPANDED_PROJECT_IDS_COOKIE = 'projectsNavExpandedIds'
const COLLAPSED_BOARD_PROJECT_IDS_COOKIE = 'projectsNavCollapsedBoardIds'
const COLLAPSED_DASHBOARD_PROJECT_IDS_COOKIE = 'projectsNavCollapsedDashboardIds'
const COLLAPSED_DOCS_PROJECT_IDS_COOKIE = 'projectsNavCollapsedDocsIds'

const PROJECT = 'project:'
const BOARDS = 'boards:'
const DASHBOARDS = 'dashboards:'
const DOCS = 'docs:'
const PAGE = pageExpansionId('')

export const projectExpansionId = (projectId: string): string => `${PROJECT}${projectId}`
export const boardsExpansionId = (projectId: string): string => `${BOARDS}${projectId}`
export const dashboardsExpansionId = (projectId: string): string => `${DASHBOARDS}${projectId}`
export const docsExpansionId = (projectId: string): string => `${DOCS}${projectId}`

const toggled = (current: ReadonlySet<string>, id: string): Set<string> => {
  const next = new Set(current)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

type ProjectsMenuExpansionInput = {
  /** The project the page on screen is inside, if it is inside one. */
  currentProjectId: string | undefined
  /** What that project's Docs tab publishes while it is in Tree view. */
  documents: Pick<ProjectDocumentsMenu, 'isPageExpanded' | 'togglePage'> | undefined
  projects: readonly ProjectRecord[]
  /** Starred's fold, which the shell remembers and the Channels menu shares. */
  starredCollapsed: boolean
  toggleStarredCollapsed: () => void
}

/**
 * What is open in the Projects menu, answered from where each thing has
 * always been remembered: Starred in the shell's cookie, and four id sets —
 * the projects whose sections are open and the projects whose boards, or
 * whose documents, are closed.
 */
export const useProjectsMenuExpansion = ({
  currentProjectId,
  documents,
  projects,
  starredCollapsed,
  toggleStarredCollapsed,
}: ProjectsMenuExpansionInput) => {
  const [archivesExpanded, setArchivesExpanded] = useState(false)
  const [expandedProjectIds, setExpandedProjectIds] = useState(() =>
    parseExpandedProjectIds(getCookie(EXPANDED_PROJECT_IDS_COOKIE)))
  const [collapsedBoardProjectIds, setCollapsedBoardProjectIds] = useState(() =>
    parseExpandedProjectIds(getCookie(COLLAPSED_BOARD_PROJECT_IDS_COOKIE)))
  const [collapsedDashboardProjectIds, setCollapsedDashboardProjectIds] = useState(() =>
    parseExpandedProjectIds(getCookie(COLLAPSED_DASHBOARD_PROJECT_IDS_COOKIE)))
  const [collapsedDocsProjectIds, setCollapsedDocsProjectIds] = useState(() =>
    parseExpandedProjectIds(getCookie(COLLAPSED_DOCS_PROJECT_IDS_COOKIE)))

  const persistExpandedProjectIds = useCallback((projectIds: ReadonlySet<string>) => {
    setCookie(EXPANDED_PROJECT_IDS_COOKIE, serializeExpandedProjectIds(projectIds))
  }, [])

  const persistCollapsedBoardProjectIds = useCallback((projectIds: ReadonlySet<string>) => {
    setCookie(COLLAPSED_BOARD_PROJECT_IDS_COOKIE, serializeExpandedProjectIds(projectIds))
  }, [])

  const persistCollapsedDashboardProjectIds = useCallback((projectIds: ReadonlySet<string>) => {
    setCookie(COLLAPSED_DASHBOARD_PROJECT_IDS_COOKIE, serializeExpandedProjectIds(projectIds))
  }, [])

  const persistCollapsedDocsProjectIds = useCallback((projectIds: ReadonlySet<string>) => {
    setCookie(COLLAPSED_DOCS_PROJECT_IDS_COOKIE, serializeExpandedProjectIds(projectIds))
  }, [])

  const expandBoards = useCallback((projectId: string) => {
    setCollapsedBoardProjectIds((current) => {
      if (!current.has(projectId)) return current
      const next = new Set(current)
      next.delete(projectId)
      persistCollapsedBoardProjectIds(next)
      return next
    })
  }, [persistCollapsedBoardProjectIds])

  // Drop remembered expansions for projects that no longer exist, so the cookie
  // cannot grow without bound as projects come and go.
  useEffect(() => {
    if (projects.length === 0) return

    setExpandedProjectIds((current) => {
      const next = retainExpandedProjectIds(current, projects)
      if (next.size === current.size) return current
      persistExpandedProjectIds(next)
      return next
    })
    setCollapsedBoardProjectIds((current) => {
      const next = retainExpandedProjectIds(current, projects)
      if (next.size === current.size) return current
      persistCollapsedBoardProjectIds(next)
      return next
    })
    setCollapsedDashboardProjectIds((current) => {
      const next = retainExpandedProjectIds(current, projects)
      if (next.size === current.size) return current
      persistCollapsedDashboardProjectIds(next)
      return next
    })
    setCollapsedDocsProjectIds((current) => {
      const next = retainExpandedProjectIds(current, projects)
      if (next.size === current.size) return current
      persistCollapsedDocsProjectIds(next)
      return next
    })
  }, [persistCollapsedBoardProjectIds, persistCollapsedDashboardProjectIds, persistCollapsedDocsProjectIds,
    persistExpandedProjectIds, projects])

  // Landing inside a project opens its sections, so a deep link never hides the
  // row the reader is standing on. It runs on entering a project and not again,
  // so collapsing the sections while you stay there sticks.
  useEffect(() => {
    if (!currentProjectId) return

    setExpandedProjectIds((current) => {
      if (current.has(currentProjectId)) return current
      const next = new Set(current).add(currentProjectId)
      persistExpandedProjectIds(next)
      return next
    })
  }, [currentProjectId, persistExpandedProjectIds])

  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => {
      if (id === groupExpansionId('starred')) return !starredCollapsed
      if (id === groupExpansionId('archived-projects')) return archivesExpanded
      if (id.startsWith(PROJECT)) return expandedProjectIds.has(id.slice(PROJECT.length))
      if (id.startsWith(BOARDS)) return !collapsedBoardProjectIds.has(id.slice(BOARDS.length))
      if (id.startsWith(DASHBOARDS)) return !collapsedDashboardProjectIds.has(id.slice(DASHBOARDS.length))
      if (id.startsWith(DOCS)) return !collapsedDocsProjectIds.has(id.slice(DOCS.length))
      if (id.startsWith(PAGE)) return documents?.isPageExpanded(id.slice(PAGE.length)) ?? fallback
      return fallback
    },
    toggle: (id) => {
      if (id === groupExpansionId('archived-projects')) {
        setArchivesExpanded((current) => !current)
      } else if (id === groupExpansionId('starred')) {
        toggleStarredCollapsed()
      } else if (id.startsWith(PROJECT)) {
        setExpandedProjectIds((current) => {
          const next = toggled(current, id.slice(PROJECT.length))
          persistExpandedProjectIds(next)
          return next
        })
      } else if (id.startsWith(BOARDS)) {
        setCollapsedBoardProjectIds((current) => {
          const next = toggled(current, id.slice(BOARDS.length))
          persistCollapsedBoardProjectIds(next)
          return next
        })
      } else if (id.startsWith(DASHBOARDS)) {
        setCollapsedDashboardProjectIds((current) => {
          const next = toggled(current, id.slice(DASHBOARDS.length))
          persistCollapsedDashboardProjectIds(next)
          return next
        })
      } else if (id.startsWith(DOCS)) {
        setCollapsedDocsProjectIds((current) => {
          const next = toggled(current, id.slice(DOCS.length))
          persistCollapsedDocsProjectIds(next)
          return next
        })
      } else if (id.startsWith(PAGE)) {
        documents?.togglePage(id.slice(PAGE.length))
      }
    },
  }), [
    archivesExpanded,
    collapsedBoardProjectIds,
    collapsedDashboardProjectIds,
    collapsedDocsProjectIds,
    documents,
    expandedProjectIds,
    persistCollapsedBoardProjectIds,
    persistCollapsedDashboardProjectIds,
    persistCollapsedDocsProjectIds,
    persistExpandedProjectIds,
    starredCollapsed,
    toggleStarredCollapsed,
  ])

  return {
    collapsedBoardProjectIds, collapsedDashboardProjectIds, collapsedDocsProjectIds,
    controller, expandBoards, expandedProjectIds,
  }
}
