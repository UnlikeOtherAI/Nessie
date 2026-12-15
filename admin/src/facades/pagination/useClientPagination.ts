import { useEffect, useState } from 'react'
import { usePageSizePreference } from './usePageSizePreference'

type PageStore = {
  load: () => { page: number }
  save: (state: { page: number }) => void
}

/**
 * Client-side pagination state shared across list/table screens: remembers the
 * viewer's preferred page size, clamps out-of-range page numbers when filters
 * shrink the list, and optionally persists the current page in a list store.
 */
export const useClientPagination = <T>(
  rows: readonly T[],
  preferenceKey: string,
  store?: PageStore,
) => {
  const [pageSize, setPageSizePreference] = usePageSizePreference(preferenceKey)
  const [requestedPage, setRequestedPage] = useState(() => store?.load().page ?? 0)
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = Math.min(requestedPage, totalPages - 1)
  const pageRows = rows.slice(page * pageSize, page * pageSize + pageSize)
  const rangeStart = rows.length === 0 ? 0 : page * pageSize + 1
  const rangeEnd = Math.min((page + 1) * pageSize, rows.length)

  useEffect(() => {
    store?.save({ page })
  }, [page, store])

  const setPageSize = (next: number) => {
    setPageSizePreference(next)
    setRequestedPage(0)
  }

  return {
    canNext: page < totalPages - 1,
    canPrevious: page > 0,
    page,
    pageCount: totalPages,
    pageRows,
    pageSize,
    rangeEnd,
    rangeStart,
    resetPage: () => setRequestedPage(0),
    setPage: setRequestedPage,
    setPageSize,
    total: rows.length,
  }
}
