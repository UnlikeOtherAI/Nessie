import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TableDetailResponse, TableRecordsQuery, TableRow } from '@nessie/schemas'
import { useTableRecordPages } from '../api'
import type { TableQueryState } from '../useTableQueryState'

/**
 * The rows the grid and the phone's list show: the bar's query read 200 at a
 * time, and the rows added here that the next read has not brought back yet.
 * It tells the bar how many rows the query matched, for the count.
 */
export const useGridRows = (detail: TableDetailResponse, state: TableQueryState) => {
  const query: TableRecordsQuery | null = state.query.mode === 'records' ? state.query : null
  const pages = useTableRecordPages(detail.table.id, query)
  const [added, setAdded] = useState<TableRow[]>([])
  const loaded = useMemo(() => pages.data?.pages.flatMap((page) => page.rows) ?? [], [pages.data])
  const pending = useMemo(() => {
    if (!added.length || !loaded.length) return added
    const seen = new Set(loaded.map((row) => row.id))
    const unseen = added.filter((row) => !seen.has(row.id))
    return unseen.length === added.length ? added : unseen
  }, [added, loaded])
  const rows = useMemo(() => pending.length ? [...loaded, ...pending] : loaded, [loaded, pending])
  // Once the query has supplied an inserted row, it owns that row even when
  // a later read omits it after a delete, a move or a change to its values.
  useEffect(() => {
    if (pending !== added) setAdded((current) => current === added ? pending : current)
  }, [added, pending])
  const total = pages.data?.pages[0]?.total ?? null
  const { setResult } = state

  useEffect(() => {
    if (total !== null) setResult({ mode: 'records', total })
  }, [setResult, total])

  // A query change starts the list again; rows added under the old one are in the new read or not shown by it.
  const queryKey = JSON.stringify([detail.table.id, query])
  const lastQuery = useRef(queryKey)
  useEffect(() => {
    if (lastQuery.current === queryKey) return
    lastQuery.current = queryKey
    setAdded([])
  }, [queryKey])

  const addLocal = useCallback((row: TableRow) => {
    if (lastQuery.current === queryKey) setAdded((current) => [...current, row])
  }, [queryKey])
  // A new row can be below the loaded pages. A successful delete must also
  // retire its local copy without dropping later inserts or refused rows.
  const removeLocal = useCallback((ids: readonly string[] | null) => {
    const removed = new Set(ids ?? pending.map((row) => row.id))
    if (removed.size) setAdded((current) => current.filter((row) => !removed.has(row.id)))
  }, [pending])
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = pages
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [fetchNextPage, hasNextPage, isFetchingNextPage])

  return {
    rows,
    total,
    showingPreviousQuery: pages.isPlaceholderData,
    loading: pages.isPending && Boolean(query),
    error: pages.isError && !pages.data ? pages.error : null,
    refetch: () => void pages.refetch(),
    loadMore,
    loadingMore: isFetchingNextPage,
    addLocal,
    removeLocal,
  }
}

export type GridRows = ReturnType<typeof useGridRows>

/**
 * The title row's Add row arrives as a count that goes up with each press;
 * this calls `onRequest` once per press, never for the count the page opened with.
 * `handled` is the last press already answered when that is not the count at
 * mount: a press made while a summary showed is answered once the rows are back.
 */
export const useAddRowRequest = (request: number, onRequest: () => void, handled = request) => {
  const seen = useRef(handled)
  const latest = useRef(onRequest)
  latest.current = onRequest
  useEffect(() => {
    if (request === seen.current) return
    seen.current = request
    latest.current()
  }, [request])
}
