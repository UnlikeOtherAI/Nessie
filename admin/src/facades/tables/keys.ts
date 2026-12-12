import type { TableQuery } from '@nessie/schemas'

/**
 * Tables: one family under `['tables']`, so a write that changes a table
 * reaches its list row, its detail, its rows and its history with one prefix.
 * The hooks that read and invalidate these live in
 * `components/features/tables/api.ts`.
 */
export const tableKeys = {
  all: ['tables'] as const,
  list: ['tables', 'list'] as const,
  bin: ['tables', 'bin'] as const,
  detail: (tableId: string) => ['tables', 'detail', tableId] as const,
  views: (tableId: string) => ['tables', 'detail', tableId, 'views'] as const,
  /** Every result of every query on one table: a row write refreshes them all. */
  rows: (tableId: string) => ['tables', 'rows', tableId] as const,
  query: (tableId: string, query: TableQuery | string) => ['tables', 'rows', tableId, query] as const,
  pages: (tableId: string, query: TableQuery | string) => ['tables', 'rows', tableId, 'pages', query] as const,
  /** What changing a column's type would empty; under the rows, so a row write asks again. */
  typePreview: (tableId: string, columnId: string, to: unknown) =>
    ['tables', 'rows', tableId, 'type-preview', columnId, to] as const,
  history: (tableId: string) => ['tables', 'history', tableId] as const,
  /** Every row write to one table, as a mutation key: what a live change waits behind. */
  write: (tableId: string) => ['tables', 'write', tableId] as const,
  import: (importId: string) => ['tables', 'imports', importId] as const,
}
