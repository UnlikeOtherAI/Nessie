import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  TableBinResponseSchema, TableDetailResponseSchema, TableListResponseSchema, TableTypeChangePreviewSchema,
  type TableColumnDefinition, type TableColumnOrder, type TableColumnUpdate, type TableCreateRequest,
  type TableDetailResponse, type TableTypeChangePreviewRequest, type TableUpdateRequest,
} from '@nessie/schemas'
import { tableKeys } from '../../../facades/tables/keys'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useMutation } from '../../../providers/useContentMutation'
import { isTablesGettingReady } from './refusals'

// Tables and their columns: the list, one table, and every change to a
// table's shape. Every table and column change answers the table's detail
// (`TableDetailResponse`), so the page that made the change shows it at once.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

export const tablePath = (tableId: string): string => `/api/tables/${encodeURIComponent(tableId)}`
const columnPath = (tableId: string, columnId: string): string =>
  `${tablePath(tableId)}/columns/${encodeURIComponent(columnId)}`

/** `database_being_created` answers with `Retry-After: 2`: wait that long, for up to two minutes. */
export const GETTING_READY_RETRY = {
  retry: (failures: number, error: unknown) => isTablesGettingReady(error) && failures < 60,
  retryDelay: 2_000,
} as const

/** The list, and while the team's database is being made, the list again every two seconds. */
export const useTablesList = (enabled = true) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: tableKeys.list,
    queryFn: () => api.get('/api/tables', TableListResponseSchema),
    refetchInterval: (query) => query.state.data?.database === 'creating' ? 2_000 : false,
  })
}

/** One table: its columns, its views, what the viewer may do, the limits. `not_available` is never retried. */
export const useTable = (tableId: string | undefined) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(tableId),
    queryKey: tableKeys.detail(tableId ?? ''),
    queryFn: () => api.get(tablePath(tableId ?? ''), TableDetailResponseSchema),
    retry: false,
  })
}

/** Put a table's fresh detail in the cache and tell the list its row changed. */
const settleDetail = async (client: QueryClient, detail: TableDetailResponse) => {
  client.setQueryData(tableKeys.detail(detail.table.id), detail)
  await Promise.all([
    client.invalidateQueries({ queryKey: tableKeys.list }),
    client.invalidateQueries({ queryKey: tableKeys.bin }),
    client.invalidateQueries({ queryKey: tableKeys.history(detail.table.id) }),
  ])
}

/**
 * Create a table. The first one also creates the team's database: while that
 * is being made the request is repeated by itself every two seconds, and
 * `failureReason` says so (`isTablesGettingReady`).
 */
export const useCreateTable = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (request: TableCreateRequest) =>
      api.post('/api/tables', request, undefined, TableDetailResponseSchema),
    ...GETTING_READY_RETRY,
    onSuccess: (detail) => settleDetail(client, detail),
    onSettled: () => client.invalidateQueries({ queryKey: tableKeys.list }),
  })
}

/** Rename, describe, or change who can see a table. */
export const useUpdateTable = (tableId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (request: TableUpdateRequest) =>
      api.patch(tablePath(tableId), request, undefined, TableDetailResponseSchema),
    onSuccess: (detail) => settleDetail(client, detail),
  })
}

/** To the bin: kept for 30 days. */
export const useDeleteTable = (tableId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete(tablePath(tableId)).then((body) => TableDetailResponseSchema.parse(body)),
    onSuccess: (detail) => settleDetail(client, detail),
  })
}

/** Back from the bin. */
export const useRestoreTable = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (tableId: string) =>
      api.post(`${tablePath(tableId)}/restore`, undefined, undefined, TableDetailResponseSchema),
    onSuccess: (detail) => settleDetail(client, detail),
  })
}

/** A table's shape changed: its detail, and every result read through its columns. */
const useSettleShape = (tableId: string) => {
  const client = useQueryClient()
  return async (detail: TableDetailResponse) => {
    await settleDetail(client, detail)
    await client.invalidateQueries({ queryKey: tableKeys.rows(tableId) })
  }
}

export const useAddColumn = (tableId: string) => {
  const api = useApiClient()
  const settle = useSettleShape(tableId)
  return useMutation({
    mutationFn: (column: TableColumnDefinition) =>
      api.post(`${tablePath(tableId)}/columns`, column, undefined, TableDetailResponseSchema),
    onSuccess: settle,
  })
}

/**
 * Rename, describe, change the choices or the type of a column. A type change
 * that would empty values is refused (`unconvertible_values`, with `count` and
 * `examples`) until it is sent again with `emptyUnconvertible: true`.
 */
export const useUpdateColumn = (tableId: string) => {
  const api = useApiClient()
  const settle = useSettleShape(tableId)
  return useMutation({
    mutationFn: ({ columnId, update }: { columnId: string; update: TableColumnUpdate }) =>
      api.patch(columnPath(tableId, columnId), update, undefined, TableDetailResponseSchema),
    onSuccess: settle,
  })
}

/**
 * What changing a column to another type would empty, asked as soon as the
 * person picks the type and before they save: "All 4,340 values convert." or
 * the count and a few of the values. Nothing changes.
 */
export const useColumnTypePreview = (
  tableId: string, columnId: string | null, to: TableTypeChangePreviewRequest | null,
) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(columnId && to),
    queryKey: tableKeys.typePreview(tableId, columnId ?? '', to),
    queryFn: () => api.post(`${columnPath(tableId, columnId ?? '')}/type-preview`, to, undefined,
      TableTypeChangePreviewSchema),
    retry: false,
  })
}

/** Remove a column: its values are kept for 30 days. */
export const useRemoveColumn = (tableId: string) => {
  const api = useApiClient()
  const settle = useSettleShape(tableId)
  return useMutation({
    mutationFn: (columnId: string) =>
      api.delete(columnPath(tableId, columnId)).then((body) => TableDetailResponseSchema.parse(body)),
    onSuccess: settle,
  })
}

export const useRestoreColumn = (tableId: string) => {
  const api = useApiClient()
  const settle = useSettleShape(tableId)
  return useMutation({
    mutationFn: (columnId: string) =>
      api.post(`${columnPath(tableId, columnId)}/restore`, undefined, undefined, TableDetailResponseSchema),
    onSuccess: settle,
  })
}

/** The whole new order of the live columns. */
export const useReorderColumns = (tableId: string) => {
  const api = useApiClient()
  const settle = useSettleShape(tableId)
  return useMutation({
    mutationFn: (order: TableColumnOrder) =>
      api.post(`${tablePath(tableId)}/columns/order`, order, undefined, TableDetailResponseSchema),
    onSuccess: settle,
  })
}

/** Deleted tables, and per live table its removed columns and deleted rows. */
export const useTablesBin = (enabled = true) => {
  const api = useApiClient()
  return useQuery({ enabled, queryKey: tableKeys.bin,
    queryFn: () => api.get('/api/tables/bin', TableBinResponseSchema) })
}

/** Delete everything in the bin for good: a person's, asked twice in the interface. */
export const useEmptyTablesBin = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post('/api/tables/bin/empty'),
    onSuccess: () => client.invalidateQueries({ queryKey: tableKeys.all }),
  })
}
