import { useCallback, useEffect, useMemo, useState } from 'react'

import { groupExpansionId, type SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import type { ProjectRecord } from '../../../lib/api-client'
import { getCookie, setCookie } from '../../../lib/storage'
import {
  parseExpandedProjectIds,
  retainExpandedProjectIds,
  serializeExpandedProjectIds,
} from '../projects-nav-expansion'
import { useCookieBackedSidebarSections } from '../useCookieBackedSidebarSections'

type ProjectNavSectionId = 'projects'

const PROJECT_NAV_SECTION_IDS: ProjectNavSectionId[] = ['projects']

const projectNavCookieName = (id: ProjectNavSectionId) => `projectsNavCollapsed-${id}`

// Every open/closed state of this menu is remembered, so the tree a person
// left behind is the tree they come back to: the two section headers through
// `useCookieBackedSidebarSections` and the shell's `starredCollapsed`, and
// these two id sets — which projects have their sections open, and which
// projects have the boards inside their Board section *closed*.
//
// The two default opposite ways round on purpose. A project's sections are
// closed until asked for, but its boards are open: this list is the only
// doorway to a board that is not the project's default — the project header
// carries no board strip — so a project whose second board nobody can see is
// a board nobody can reach (AGENTS.md → "Rule zero").
const EXPANDED_PROJECT_IDS_COOKIE = 'projectsNavExpandedIds'
const COLLAPSED_BOARD_PROJECT_IDS_COOKIE = 'projectsNavCollapsedBoardIds'

const PROJECT = 'project:'
const BOARDS = 'boards:'

export const projectExpansionId = (projectId: string): string => `${PROJECT}${projectId}`
export const boardsExpansionId = (projectId: string): string => `${BOARDS}${projectId}`

const toggled = (current: ReadonlySet<string>, id: string): Set<string> => {
  const next = new Set(current)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

type ProjectsMenuExpansionInput = {
  /** The project the page on screen is inside, if it is inside one. */
  currentProjectId: string | undefined
  projects: readonly ProjectRecord[]
  /** Starred's fold, which the shell remembers and the Channels menu shares. */
  starredCollapsed: boolean
  toggleStarredCollapsed: () => void
}

/**
 * What is open in the Projects menu, answered from where each thing has
 * always been remembered: Starred in the shell's cookie, Projects in its own,
 * and two id sets — the projects whose sections are open and the projects
 * whose boards are closed.
 */
export const useProjectsMenuExpansion = ({
  currentProjectId,
  projects,
  starredCollapsed,
  toggleStarredCollapsed,
}: ProjectsMenuExpansionInput) => {
  const { collapsedSections, toggleSection } = useCookieBackedSidebarSections(
    PROJECT_NAV_SECTION_IDS,
    projectNavCookieName,
  )
  const [expandedProjectIds, setExpandedProjectIds] = useState(() =>
    parseExpandedProjectIds(getCookie(EXPANDED_PROJECT_IDS_COOKIE)))
  const [collapsedBoardProjectIds, setCollapsedBoardProjectIds] = useState(() =>
    parseExpandedProjectIds(getCookie(COLLAPSED_BOARD_PROJECT_IDS_COOKIE)))

  const persistExpandedProjectIds = useCallback((projectIds: ReadonlySet<string>) => {
    setCookie(EXPANDED_PROJECT_IDS_COOKIE, serializeExpandedProjectIds(projectIds))
  }, [])

  const persistCollapsedBoardProjectIds = useCallback((projectIds: ReadonlySet<string>) => {
    setCookie(COLLAPSED_BOARD_PROJECT_IDS_COOKIE, serializeExpandedProjectIds(projectIds))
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
  }, [persistCollapsedBoardProjectIds, persistExpandedProjectIds, projects])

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
      if (id === groupExpansionId('projects')) return !(collapsedSections.projects ?? false)
      if (id.startsWith(PROJECT)) return expandedProjectIds.has(id.slice(PROJECT.length))
      if (id.startsWith(BOARDS)) return !collapsedBoardProjectIds.has(id.slice(BOARDS.length))
      return fallback
    },
    toggle: (id) => {
      if (id === groupExpansionId('starred')) {
        toggleStarredCollapsed()
      } else if (id === groupExpansionId('projects')) {
        toggleSection('projects')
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
      }
    },
  }), [
    collapsedBoardProjectIds,
    collapsedSections.projects,
    expandedProjectIds,
    persistCollapsedBoardProjectIds,
    persistExpandedProjectIds,
    starredCollapsed,
    toggleSection,
    toggleStarredCollapsed,
  ])

  return { collapsedBoardProjectIds, controller, expandBoards, expandedProjectIds }
}
