/** Where the Tables section's screens are. docs/plans/2026-11-17-team-databases/interface.md → "Where it lives" */
export const TABLES_PATH = '/tables'
export const TABLES_IMPORT_PATH = '/tables/import'
export const TABLES_DELETED_PATH = '/tables/deleted'
export const tablePagePath = (tableId: string): string => `${TABLES_PATH}/${encodeURIComponent(tableId)}`
export const tableRowPath = (tableId: string, rowId: string): string =>
  `${tablePagePath(tableId)}/rows/${encodeURIComponent(rowId)}`
/** Import rows into a table that exists, from its More menu. */
export const tableImportIntoPath = (tableId: string): string =>
  `${TABLES_IMPORT_PATH}?${new URLSearchParams({ into: tableId })}`
