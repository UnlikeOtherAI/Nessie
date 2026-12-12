import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useMemo, useRef } from 'react'
import type { TableColumn } from '@nessie/schemas'
import { liveColumns, type GridColumn } from './column-types'
import { LOAD_AHEAD_ROWS } from './grid-geometry'

/** Live columns with hidden keys removed, memoized for grid and phone list views. */
export const useVisibleColumns = (
  detailColumns: readonly TableColumn[],
  hiddenKeys: readonly string[],
): { allColumns: GridColumn[]; columns: GridColumn[] } => {
  const allColumns = useMemo(() => liveColumns(detailColumns), [detailColumns])
  const columns = useMemo(() => {
    const hidden = new Set(hiddenKeys)
    return allColumns.filter((column) => !hidden.has(column.key))
  }, [allColumns, hiddenKeys])
  return { allColumns, columns }
}

/**
 * Shared row virtualizer with look-ahead page fetching for both `TableGrid`
 * and `TableRowList`.
 */
export const useVirtualizedTableRows = ({
  estimateSize,
  loadMore,
  overscan,
  rowCount,
  scrollPaddingEnd,
  scrollPaddingStart,
}: {
  estimateSize: number
  loadMore: () => void
  overscan: number
  rowCount: number
  scrollPaddingEnd?: number
  scrollPaddingStart?: number
}) => {
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: rowCount,
    estimateSize: () => estimateSize,
    getScrollElement: () => scrollRef.current,
    overscan,
    scrollPaddingEnd,
    scrollPaddingStart,
  })
  const items = virtualizer.getVirtualItems()
  const lastIndex = items[items.length - 1]?.index ?? 0

  useEffect(() => {
    if (rowCount > 0 && lastIndex >= rowCount - LOAD_AHEAD_ROWS) loadMore()
  }, [lastIndex, loadMore, rowCount])

  return { items, scrollRef, virtualizer }
}
