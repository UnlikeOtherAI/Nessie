import { useCallback, useMemo, useState } from 'react'
import type {
  TableColumn, TableOrder, TablePredicate, TableQuery, TableView,
} from '@nessie/schemas'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import {
  buildTableQuery, countConditions, isNarrowed, offersSaveView, offersViewExport, partsFromQuery, partsFromView,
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
  /** An action on the bar includes the text already entered, even before the next read. */
  requestedQuery: TableQuery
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
  /** The current query would produce a different file from a whole-table export. */
  offersViewExport: boolean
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

const openView = (view: TableView | null) => {
  const parts = partsFromView(view)
  return { opened: { id: view?.id, saved: parts }, parts }
}

/**
 * The one state the bar, the grid and the question panel share for a table.
 * Opening another view starts again from that view; nothing here is kept in
 * the address except which view is open (`?view=`).
 */
export const useTableQueryState = (
  table: { key: string }, columns: readonly TableColumn[], view: TableView | null,
  finishEdit: () => boolean,
): TableQueryState => {
  const [{ opened, parts }, setHeld] = useState(() => openView(view))
  const [openPopover, setOpenPopover] = useState<TableBarPopover | null>(null)
  // A rename, column resize or footer change also updates updatedAt. Only a
  // different tab or a changed saved query replaces the draft and its panel.
  const saved = partsFromView(view)
  if (opened.id !== view?.id || !sameTableQueryParts(opened.saved, saved)) {
    setHeld(openView(view))
    setOpenPopover(null)
  }
  const update = useCallback((change: (current: TableQueryParts) => TableQueryParts) => {
    if (!finishEdit()) return
    setHeld((current) => current.opened === opened ? { opened, parts: change(current.parts) } : current)
  }, [finishEdit, opened])

  const [reported, setReported] = useState<{ key: string; result: TableResultSummary } | null>(null)
  // Debounce typing only. The first query for a newly opened tab always uses its saved search,
  // even on a quick A → B → A while the previous A's search is still settled.
  const input = useMemo(() => ({ opened, text: parts.search }), [opened, parts.search])
  const settled = useDebouncedValue(input, SEARCH_SETTLE_MS)
  const search = settled.opened === opened ? settled.text : opened.saved.search
  const liveKeys = useMemo(() => columns.filter((column) => !column.removedAt).map((column) => column.key), [columns])
  const query = useMemo(
    () => buildTableQuery(table.key, { ...parts, search }, liveKeys), [liveKeys, parts, search, table.key],
  )
  const requestedQuery = search === parts.search ? query : buildTableQuery(table.key, parts, liveKeys)
  // A previous page can stay on screen through the next read. Its count
  // belongs only to the query that returned it, including its settled search.
  const key = JSON.stringify(query)
  const setResult = useCallback((value: TableResultSummary | null) => {
    setReported(value ? { key, result: value } : null)
  }, [key])
  const result = reported?.key === key && query.search === requestedQuery.search ? reported.result : null

  return {
    parts,
    query,
    requestedQuery,
    setWhere: (where) => update((current) => ({ ...current, where })),
    setOrder: (order) => update((current) => ({ ...current, order })),
    setHidden: (hidden) => update((current) => ({ ...current, hidden })),
    setSummary: (summary) => update((current) => ({ ...current, summary })),
    setSearch: (next) => update((current) => ({ ...current, search: next })),
    replaceQuery: (next) => update((current) => ({ ...partsFromQuery(next), hidden: current.hidden })),
    clearFilter: () => update((current) => ({ ...current, where: null })),
    reset: () => { if (finishEdit()) setHeld(openView(view)) },
    conditionCount: countConditions(parts.where),
    offersViewExport: offersViewExport(parts),
    savable: offersSaveView(parts, view),
    narrowed: isNarrowed(parts),
    changedFromView: !sameTableQueryParts(parts, saved),
    result,
    setResult,
    openPopover,
    setOpenPopover: next => { if (!next || finishEdit()) setOpenPopover(next) },
  }
}
