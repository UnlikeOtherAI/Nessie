/**
 * Every `/api/tables` route as a React Query hook, typed from `@nessie/schemas`,
 * and the one translation of a refusal's `code` into a sentence. The grid and
 * query tranches import this file and do not edit it.
 *
 * | Route | Hook |
 * | --- | --- |
 * | `GET /api/tables` | `useTablesList` |
 * | `POST /api/tables` | `useCreateTable` |
 * | `GET /api/tables/:tableId` | `useTable` |
 * | `PATCH /api/tables/:tableId` | `useUpdateTable` |
 * | `DELETE /api/tables/:tableId` | `useDeleteTable` |
 * | `POST /api/tables/:tableId/restore` | `useRestoreTable` |
 * | `POST /api/tables/:tableId/columns` | `useAddColumn` |
 * | `PATCH /api/tables/:tableId/columns/:columnId` | `useUpdateColumn` |
 * | `POST /api/tables/:tableId/columns/:columnId/type-preview` | `useColumnTypePreview` |
 * | `DELETE /api/tables/:tableId/columns/:columnId` | `useRemoveColumn` |
 * | `POST /api/tables/:tableId/columns/:columnId/restore` | `useRestoreColumn` |
 * | `POST /api/tables/:tableId/columns/order` | `useReorderColumns` |
 * | `POST /api/tables/:tableId/query` | `useTableQuery`, `useTableRecordPages` |
 * | `POST /api/tables/:tableId/query-draft` | `useTableQueryDraft` |
 * | `POST /api/tables/:tableId/rows` | `useWriteTableRows` |
 * | `GET`, `POST` `/api/tables/:tableId/views` | `useTableViews`, `useSaveTableView` |
 * | `PATCH`, `DELETE` `/api/tables/:tableId/views/:viewId` | `useUpdateTableView`, `useDeleteTableView` |
 * | `GET /api/tables/:tableId/history` | `useTableHistory` |
 * | `POST /api/tables/:tableId/export` | `exportTable`, `useExportTable` |
 * | `POST /api/tables/imports/preview` | `usePreviewTableImport` |
 * | `POST /api/tables/imports` | `useStartTableImport` |
 * | `GET /api/tables/imports/:importId` | `useTableImport` |
 * | `GET /api/tables/bin` | `useTablesBin` |
 * | `POST /api/tables/bin/empty` | `useEmptyTablesBin` |
 *
 * Keys: `tableKeys` in `facades/tables/keys.ts`, under one root, `['tables']`.
 */
export { tableKeys } from '../../../facades/tables/keys'
export {
  GETTING_READY_RETRY, tablePath, useAddColumn, useColumnTypePreview, useCreateTable, useDeleteTable, useEmptyTablesBin,
  useRemoveColumn, useReorderColumns, useRestoreColumn, useRestoreTable, useTable, useTablesBin, useTablesList,
  useUpdateColumn, useUpdateTable,
} from './api-tables'
export {
  refreshAfterRowWrites, useDeleteTableView, useSaveTableView, useTableHistory, useTableQuery, useTableQueryDraft,
  useTableRecordPages,
  useTableViews, useUpdateTableView, useWriteTableRows,
} from './api-rows'
export { exportTable, useExportTable, usePreviewTableImport, useStartTableImport, useTableImport } from './api-transfer'
export {
  gridLoadReason, isTableNotAvailable, isTablesGettingReady, isTablesUnavailable, tableRefusal, tableRefusalMessage,
  type TableRefusalDetail, type TableValueTarget,
} from './refusals'
