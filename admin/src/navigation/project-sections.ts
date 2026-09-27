/**
 * A project's sections, in one list.
 *
 * Two surfaces render them and they must not drift: the Projects sidebar draws
 * them as a project's subpages, and `ProjectView` routes to them. The sidebar
 * is the only doorway — the project header no longer carries a section
 * dropdown — so a section missing from this list is a section nobody can
 * reach (AGENTS.md → "Rule zero").
 *
 * Backlog and Insights are project-level, so they appear when *any* board of
 * the project runs sprints, not only when the board on screen does.
 */

import {
  BookOpen,
  ChartColumn,
  ChartPie,
  Columns3,
  Gauge,
  ListChecks,
  Settings,
  type LucideIcon,
} from 'lucide-react'

/** The glyph for a board row, shared by the Boards section and each board under it. */
export const BOARD_ICON = Columns3

export type ProjectSectionId =
  | 'overview'
  | 'board'
  | 'backlog'
  | 'insights'
  | 'docs'
  | 'dashboards'
  | 'settings'

export type ProjectSection = {
  /** The row's glyph. Every section carries one, so the column reads as a list. */
  icon: LucideIcon
  id: ProjectSectionId
  label: string
  to: string
}

/**
 * The sections of a project's one Settings page, in strip order. The page
 * reads its section from `?section=` (`useTabParam`, so an unknown value
 * degrades to General); every doorway into Settings builds its address with
 * `projectSettingsPath` rather than spelling the query itself.
 */
export const PROJECT_SETTINGS_SECTIONS = [
  'general',
  'people',
  'boards',
  'fields',
  'sources',
  'computers',
] as const

export type ProjectSettingsSectionId = (typeof PROJECT_SETTINGS_SECTIONS)[number]

/** A project's Settings at one section; General, the default, drops the param. */
export const projectSettingsPath = (
  projectId: string,
  section: ProjectSettingsSectionId = 'general',
): string =>
  section === 'general'
    ? `/projects/${projectId}/settings`
    : `/projects/${projectId}/settings?section=${section}`

/** The section a project pathname is showing; the bare project route is Overview. */
export const projectSectionIdFromPathname = (pathname: string): ProjectSectionId => {
  const suffix = /\/projects\/[^/]+\/([^/?#]+)/.exec(pathname)?.[1]
  switch (suffix) {
    case 'board':
    case 'boards':
      return 'board'
    case 'backlog':
    case 'insights':
    case 'docs':
    case 'dashboards':
    case 'settings':
      return suffix
    default:
      return 'overview'
  }
}

type ProjectSectionsInput = {
  /** Work in this project waiting on the reader, shown against Board. */
  assignedWorkCount?: number
  isScrum: boolean
  /** Knowledge in this project waiting on the reader, shown against Docs. */
  knowledgeCount?: number
  projectId: string
}

const withCount = (label: string, count: number): string =>
  count > 0 ? `${label} (${count})` : label

export const projectSections = ({
  assignedWorkCount = 0,
  isScrum,
  knowledgeCount = 0,
  projectId,
}: ProjectSectionsInput): ProjectSection[] => [
  { icon: Gauge, id: 'overview', label: 'Overview', to: `/projects/${projectId}` },
  {
    icon: BOARD_ICON,
    id: 'board',
    // Plural: the section holds every board of the project, and it says so even
    // while a project has only one. It opens the working board; the boards
    // themselves are drawn under it, and their list with New board is
    // Settings › Boards.
    label: withCount('Boards', assignedWorkCount),
    to: `/projects/${projectId}/board`,
  },
  ...(isScrum
    ? ([
        {
          icon: ListChecks,
          id: 'backlog',
          label: 'Backlog',
          to: `/projects/${projectId}/backlog`,
        },
        {
          icon: ChartColumn,
          id: 'insights',
          label: 'Insights',
          to: `/projects/${projectId}/insights`,
        },
      ] satisfies ProjectSection[])
    : []),
  {
    icon: BookOpen,
    id: 'docs',
    label: withCount('Docs', knowledgeCount),
    to: `/projects/${projectId}/docs`,
  },
  // Dashboards used to be a sub-page of Knowledge, where a project's own live
  // data sat behind a doorway that said "documents". They belong to the
  // project whose numbers they show.
  {
    icon: ChartPie,
    id: 'dashboards',
    label: 'Dashboards',
    to: `/projects/${projectId}/dashboards`,
  },
  // Computers is not a section: machines shared with the project are
  // Settings › Computers, beside the project's other configuration.
  { icon: Settings, id: 'settings', label: 'Settings', to: `/projects/${projectId}/settings` },
]
