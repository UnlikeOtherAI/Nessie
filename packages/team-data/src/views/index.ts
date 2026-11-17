// Saved views: a named query on one table, stored with columns by id.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Saved views"
export {
  deleteTableView,
  listTableViews,
  saveTableView,
  type ServedTableView,
  type TableViewInput,
} from './store.js'
export {
  servedViewLayout,
  servedViewQuery,
  storedViewLayout,
  storedViewQuery,
  type TableViewDroppedPart,
} from './translate.js'
export {
  createViewOfTable, deleteViewOfTable, getTableDetail, listViewsOfTable, updateViewOfTable, type TableDetail,
} from './service.js'
