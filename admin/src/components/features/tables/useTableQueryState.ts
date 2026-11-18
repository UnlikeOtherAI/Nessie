import { useCallback, useMemo, useState } from 'react'
import type {
  TableColumn, TableOrder, TablePredicate, TableQuery, TableView,
} from '@nessie/schemas'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import {
  buildTableQuery, countConditions, hasRefinement, isNarrowed, offersSaveView, partsFromQuery, partsFromView,
  sameTableQueryParts,
  type TableQueryParts, type TableSummaryParts,
} from './query-state'

/** Which of the bar's popovers is open; each is anchored to its own button. */
export type TableBarPopover = 'filter' | 'sort' | 'columns' | 'summarise' | 'saveView'

/** What the grid last showed, for the count at the end of the bar. */
export type TableResultSummary = { mode: 'records' | 'aggregate'; total: number }

/** Search waits this long after the last key before the grid reads again. */
const SEARCH_SETTLE_MS = 250

export type TableQueryState = {
  /** What the bar has set, as the person sees it (search as typed). */
  parts: TableQueryParts
  /** The query document the grid runs: the parts, with the search once typing pauses. */
  query: TableQuery
  setWhere: (where: TablePredicate | null) => void
  setOrder: (order: TableOrder[]) => void
  setHidden: (hidden: string[]) => void
  setSummary: (summary: TableSummaryParts | null) => void
  setSearch: (search: string) => void
  /** Fill every part from a query document: a drafted question, Edit as code, a group's rows. */
  replaceQuery: (query: TableQuery) => void
  /** Clear the filter, keeping the sort, the hidden columns and the search. */
  clearFilter: () => void
  /** Back to what the open view (or All rows) shows. */
  reset: () => void
  /** The Filter button's count. */
  conditionCount: number
  /** A filter, a sort or a summary is on: Export these rows is offered. */
  refined: boolean
  /** What is showing differs from the selected tab: Save as a view is offered. */
  savable: boolean
  /** Fewer rows than the table's are shown: the count reads "312 of 4,340 rows". */
  narrowed: boolean
  /** The bar differs from the open view: Update with what is showing has something to keep. */
  changedFromView: boolean
  result: TableResultSummary | null
  /** The grid reports what it shows. */
  setResult: (result: TableResultSummary | null) => void
  openPopover: TableBarPopover | null
  setOpenPopover: (popover: TableBarPopover | null) => void
}

/**
 * The one state the bar, the grid and the question panel share for a table.
 * Opening another view starts again from that view; nothing here is kept in
 * the address except which view is open (`?view=`).
 */
export const useTableQueryState = (
  table: { key: string }, columns: readonly TableColumn[], view: TableView | null,
): TableQueryState => {
  const viewKey = view ? `${view.id}:${view.updatedAt}` : 'all'
  const [held, setHeld] = useState<{ key: string; parts: TableQueryParts }>(() => ({
    key: viewKey, parts: partsFromView(view),
  }))
  const parts = held.key === viewKey ? held.parts : partsFromView(view)
  const update = useCallback((change: (current: TableQueryParts) => TableQueryParts) => {
    setHeld((current) => ({
      key: viewKey, parts: change(current.key === viewKey ? current.parts : partsFromView(view)),
    }))
  }, [view, viewKey])

  const [result, setResult] = useState<TableResultSummary | null>(null)
  const [openPopover, setOpenPopover] = useState<TableBarPopover | null>(null)
  const search = useDebouncedValue(parts.search, SEARCH_SETTLE_MS)
  const liveKeys = useMemo(() => columns.filter((column) => !column.removedAt).map((column) => column.key), [columns])
  const query = useMemo(
    () => buildTableQuery(table.key, { ...parts, search }, liveKeys), [liveKeys, parts, search, table.key],
  )

  return {
    parts,
    query,
    setWhere: (where) => update((current) => ({ ...current, where })),
    setOrder: (order) => update((current) => ({ ...current, order })),
    setHidden: (hidden) => update((current) => ({ ...current, hidden })),
    setSummary: (summary) => update((current) => ({ ...current, summary })),
    setSearch: (next) => update((current) => ({ ...current, search: next })),
    replaceQuery: (next) => update((current) => ({ ...partsFromQuery(next), hidden: current.hidden })),
    clearFilter: () => update((current) => ({ ...current, where: null })),
    reset: () => setHeld({ key: viewKey, parts: partsFromView(view) }),
    conditionCount: countConditions(parts.where),
    refined: hasRefinement(parts),
    savable: offersSaveView(parts, view),
    narrowed: isNarrowed(parts),
    changedFromView: !sameTableQueryParts(parts, partsFromView(view)),
    result,
    setResult,
    openPopover,
    setOpenPopover,
  }
}
