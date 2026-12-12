/**
 * Every `/api/v1/tables` route as a React Query hook, typed from `@nessie/schemas`,
 * and the one translation of a refusal's `code` into a sentence. The grid and
 * query tranches import this file and do not edit it.
 *
 * | Route | Hook |
 * | --- | --- |
 * | `GET /api/v1/tables` | `useTablesList` |
 * | `POST /api/v1/tables` | `useCreateTable` |
 * | `GET /api/v1/tables/:tableId` | `useTable` |
 * | `PATCH /api/v1/tables/:tableId` | `useUpdateTable` |
 * | `DELETE /api/v1/tables/:tableId` | `useDeleteTable` |
 * | `POST /api/v1/tables/:tableId/restore` | `useRestoreTable` |
 * | `POST /api/v1/tables/:tableId/columns` | `useAddColumn` |
 * | `PATCH /api/v1/tables/:tableId/columns/:columnId` | `useUpdateColumn` |
 * | `POST /api/v1/tables/:tableId/columns/:columnId/type-preview` | `useColumnTypePreview` |
 * | `DELETE /api/v1/tables/:tableId/columns/:columnId` | `useRemoveColumn` |
 * | `POST /api/v1/tables/:tableId/columns/:columnId/restore` | `useRestoreColumn` |
 * | `POST /api/v1/tables/:tableId/columns/order` | `useReorderColumns` |
 * | `POST /api/v1/tables/:tableId/query` | `useTableQuery`, `useTableRecordPages` |
 * | `POST /api/v1/tables/:tableId/query-draft` | `useTableQueryDraft` |
 * | `POST /api/v1/tables/:tableId/rows` | `useWriteTableRows` |
 * | `GET`, `POST` `/api/v1/tables/:tableId/views` | `useTableViews`, `useSaveTableView` |
 * | `PATCH`, `DELETE` `/api/v1/tables/:tableId/views/:viewId` | `useUpdateTableView`, `useDeleteTableView` |
 * | `GET /api/v1/tables/:tableId/history` | `useTableHistory` |
 * | `POST /api/v1/tables/:tableId/export` | `exportTable`, `useExportTable` |
 * | `POST /api/v1/tables/imports/preview` | `usePreviewTableImport` |
 * | `POST /api/v1/tables/imports` | `useStartTableImport` |
 * | `GET /api/v1/tables/imports/:importId` | `useTableImport` |
 * | `GET /api/v1/tables/bin` | `useTablesBin` |
 * | `POST /api/v1/tables/bin/empty` | `useEmptyTablesBin` |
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
