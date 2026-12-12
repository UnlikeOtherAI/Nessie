import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query'
import {
  TABLE_FIXED_LIMITS, TableHistoryResponseSchema, TableQueryDraftResponseSchema, TableQueryResultSchema,
  TableRecordsResultSchema, TableViewSchema, TableWriteRowsResultSchema,
  type TableHistoryResponse, type TableQuery, type TableQueryDraftRequest, type TableRecordsQuery,
  type TableRecordsResult, type TableViewSaveRequest, type TableViewUpdateRequest, type TableWriteRowsRequest,
} from '@nessie/schemas'
import { z } from 'zod'
import { tableKeys } from '../../../facades/tables/keys'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useMutation } from '../../../providers/useContentMutation'
import { tablePath } from './api-tables'

// Reading a table's rows, asking it a question, writing rows, its saved views
// and its history. docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

/**
 * One query, run once: a count, a summary, or one page of rows. Its key is the
 * query itself, so changing a filter is a new read and the previous answer
 * stays on screen until it arrives.
 */
export const useTableQuery = (tableId: string | undefined, query: TableQuery | null) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(tableId && query),
    queryKey: tableKeys.query(tableId ?? '', query ?? ''),
    queryFn: () => api.post(`${tablePath(tableId ?? '')}/query`, query, undefined, TableQueryResultSchema),
    placeholderData: (previous) => previous,
    retry: false,
  })
}

/**
 * The grid's rows: pages of 200 by cursor, a further page when the grid asks.
 * The cursor is valid only with the same query, so it is never part of the
 * query the caller builds.
 */
export const useTableRecordPages = (tableId: string | undefined, query: TableRecordsQuery | null) => {
  const api = useApiClient()
  return useInfiniteQuery<TableRecordsResult, Error, InfiniteData<TableRecordsResult>, readonly unknown[],
    string | undefined>({
    enabled: Boolean(tableId && query),
    queryKey: tableKeys.pages(tableId ?? '', query ?? ''),
    initialPageParam: undefined,
    queryFn: ({ pageParam }) => api.post(`${tablePath(tableId ?? '')}/query`, {
      ...query, take: query?.take ?? TABLE_FIXED_LIMITS.gridPageRows, ...(pageParam ? { cursor: pageParam } : {}),
    }, undefined, TableRecordsResultSchema),
    getNextPageParam: (last) => last.cursor,
    placeholderData: (previous) => previous,
    retry: false,
  })
}

/** Plain language in, a query document out; nothing is run. */
export const useTableQueryDraft = (tableId: string) => {
  const api = useApiClient()
  return useMutation({
    mutationFn: (request: TableQueryDraftRequest) =>
      api.post(`${tablePath(tableId)}/query-draft`, request, undefined, TableQueryDraftResponseSchema),
  })
}

/** Read again what a row write changes: the table's rows, detail, history and the list. */
export const refreshAfterRowWrites = (client: QueryClient, tableId: string) => Promise.all([
  client.invalidateQueries({ queryKey: tableKeys.rows(tableId) }),
  client.invalidateQueries({ queryKey: tableKeys.detail(tableId) }),
  client.invalidateQueries({ queryKey: tableKeys.history(tableId) }),
  client.invalidateQueries({ queryKey: tableKeys.list }),
])

/**
 * Every row write, in any mode. Each row answers accepted or refused with its
 * reason (`outcomes`). By default the table's rows, detail, list and history
 * are read again before the write settles; the grid's cell writes pass
 * `refresh: false` and read once after the last of a run of them
 * (`useRowWrites`). Every write carries `tableKeys.write`, which a live change
 * waits behind.
 */
export const useWriteTableRows = (tableId: string, { refresh = true }: { refresh?: boolean } = {}) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationKey: tableKeys.write(tableId),
    mutationFn: (request: TableWriteRowsRequest) =>
      api.post(`${tablePath(tableId)}/rows`, request, undefined, TableWriteRowsResultSchema),
    onSuccess: refresh ? () => refreshAfterRowWrites(client, tableId) : undefined,
  })
}

const viewPath = (tableId: string, viewId: string) => `${tablePath(tableId)}/views/${encodeURIComponent(viewId)}`

/** The saved views; the table's detail carries the same list. */
export const useTableViews = (tableId: string | undefined) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(tableId),
    queryKey: tableKeys.views(tableId ?? ''),
    queryFn: () => api.get(`${tablePath(tableId ?? '')}/views`, z.array(TableViewSchema)),
  })
}

/** A view changed: the views, and the detail that lists them for the tab strip. */
const useSettleViews = (tableId: string) => {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: tableKeys.detail(tableId) })
}

export const useSaveTableView = (tableId: string) => {
  const api = useApiClient()
  const settle = useSettleViews(tableId)
  return useMutation({
    mutationFn: (request: TableViewSaveRequest) =>
      api.post(`${tablePath(tableId)}/views`, request, undefined, TableViewSchema),
    onSuccess: settle,
  })
}

export const useUpdateTableView = (tableId: string) => {
  const api = useApiClient()
  const settle = useSettleViews(tableId)
  return useMutation({
    mutationFn: ({ viewId, update }: { viewId: string; update: TableViewUpdateRequest }) =>
      api.patch(viewPath(tableId, viewId), update, undefined, TableViewSchema),
    onSuccess: settle,
  })
}

export const useDeleteTableView = (tableId: string) => {
  const api = useApiClient()
  const settle = useSettleViews(tableId)
  return useMutation({
    mutationFn: (viewId: string) => api.delete(viewPath(tableId, viewId)),
    onSuccess: settle,
  })
}

/** The change log, newest first, a page at a time. */
export const useTableHistory = (tableId: string | undefined, enabled = true) => {
  const api = useApiClient()
  return useInfiniteQuery<TableHistoryResponse, Error, InfiniteData<TableHistoryResponse>, readonly unknown[],
    string | undefined>({
    enabled: Boolean(tableId) && enabled,
    queryKey: tableKeys.history(tableId ?? ''),
    initialPageParam: undefined,
    queryFn: ({ pageParam }) => api.get(`${tablePath(tableId ?? '')}/history${
      pageParam ? `?${new URLSearchParams({ cursor: pageParam })}` : ''}`, TableHistoryResponseSchema),
    getNextPageParam: (last) => last.cursor,
  })
}
