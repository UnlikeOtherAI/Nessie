// Tables and columns: docs/plans/2026-11-17-team-databases/data-and-queries.md.
// Access lives beside it in `../access.ts` and is exported from here, so the
// root index stays as F left it.
export { tableAccess, resolveTableViewerForUser, type TableAccessDecision } from '../access.js'
export {
  findTable, inTeamDatabase, loadDeletedReadableTable, loadReadableTable, loadTableCatalog, lockedTable, nowOf,
  readableTables,
} from './load.js'
export {
  createTable, deleteTable, getTable, listTables, publicColumn, publicTable, restoreTable, updateTable,
  type TableChangeResult, type TableWithColumns,
} from './tables.js'
export {
  addColumn, previewColumnTypeChange, removeColumn, reorderColumns, restoreColumn, updateColumn,
} from './columns.js'
export { selectColumns, selectTables, type CatalogTable } from './bookkeeping.js'
export { keyFromName, uniqueKey, choiceCodeFromLabel } from './names.js'
export { notAvailable, pointer, refuse, tableRefusal } from './refusal.js'
