import { useLocation } from 'react-router-dom'

// Where Tables' screens are. Tables live in Docs: the team's at
// `/knowledge-base/tables`, a project's inside that project's Docs at
// `/projects/:projectId/docs/tables`. A table opened from a project's list
// stays inside the project, so its row pages, its import and the way back are
// the project's too; the same table is also reachable at the team address,
// which is the one a link or a conversation card names.
// docs/standards/team-tables.md → "Where people find tables"

export const TABLES_PATH = '/knowledge-base/tables'
export const TABLES_IMPORT_PATH = `${TABLES_PATH}/import`
export const TABLES_DELETED_PATH = `${TABLES_PATH}/deleted`

/** A table's own address, the one a copied link and a conversation card carry. */
export const tablePagePath = (tableId: string, viewId?: string): string => {
  const path = `${TABLES_PATH}/${encodeURIComponent(tableId)}`
  return viewId ? `${path}?${new URLSearchParams({ view: viewId })}` : path
}

/** A project's tables, in its Docs. */
export const projectTablesPath = (projectId: string): string =>
  `/projects/${encodeURIComponent(projectId)}/docs/tables`

/** Every address a Tables screen opens, under one list. */
export type TablesPaths = {
  /** The list these screens go back to. */
  list: string
  /** The project the list is narrowed to; null for the whole team's list. */
  projectId: string | null
  import: string
  /** Import rows into a table that exists, from its More menu. */
  importInto: (tableId: string) => string
  /** Recently deleted is the team's, wherever it is opened from. */
  deleted: string
  table: (tableId: string) => string
  row: (tableId: string, rowId: string) => string
}

export const tablesPathsFor = (projectId: string | null): TablesPaths => {
  const list = projectId ? projectTablesPath(projectId) : TABLES_PATH
  const table = (tableId: string) => `${list}/${encodeURIComponent(tableId)}`
  return {
    deleted: TABLES_DELETED_PATH,
    import: `${list}/import`,
    importInto: (tableId) => `${list}/import?${new URLSearchParams({ into: tableId })}`,
    list,
    projectId,
    row: (tableId, rowId) => `${table(tableId)}/rows/${encodeURIComponent(rowId)}`,
    table,
  }
}

export const TEAM_TABLES_PATHS = tablesPathsFor(null)

const PROJECT_TABLES = /^\/projects\/([^/]+)\/docs\/tables(?:\/|$)/

/** The project whose tables a pathname is under, or null for the team's. */
export const tablesProjectIdFromPathname = (pathname: string): string | null => {
  const match = PROJECT_TABLES.exec(pathname)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

/** The addresses for the screen the person is on: a project's when they came in through its Docs. */
export const useTablesPaths = (): TablesPaths => tablesPathsFor(tablesProjectIdFromPathname(useLocation().pathname))
