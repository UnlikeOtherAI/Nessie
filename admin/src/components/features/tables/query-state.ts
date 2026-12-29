import {
  TABLE_FIXED_LIMITS, TABLE_QUERY_LIMITS,
  type TableDimension, type TableHaving, type TableMetric, type TableOrder, type TablePredicate, type TableQuery,
  type TableView, type TableViewLayout,
} from '@nessie/schemas'

// What the bar above a table's grid has set — Filter, Sort, Columns,
// Summarise and Search — and the one query document built from it. The grid
// runs that document, Save as a view keeps it, and the question panel fills it.
// docs/plans/2026-11-17-team-databases/interface.md → "Filter, Sort, Columns, Summarise"

/** A summary: rows grouped by one to three columns, and what to show for each group. */
export type TableSummaryParts = {
  dimensions: TableDimension[]
  metrics: TableMetric[]
  having?: TableHaving
}

export type TableQueryParts = {
  /** Filter: the conditions, `null` for none. */
  where: TablePredicate | null
  /** Sort: up to three columns. */
  order: TableOrder[]
  /** Columns: the keys of the columns hidden from the grid. */
  hidden: string[]
  /** Summarise: `null` while the grid shows rows. */
  summary: TableSummaryParts | null
  /** Search this table: rows where any text column contains this, whatever the capitals. */
  search: string
}

export const EMPTY_TABLE_QUERY_PARTS: TableQueryParts = { where: null, order: [], hidden: [], summary: null, search: '' }

/** The number the Filter button shows: one for each condition, however they are grouped. */
export const countConditions = (where: TablePredicate | null | undefined): number => {
  if (!where) return 0
  if (where.kind === 'and' || where.kind === 'or') return where.items.reduce((sum, item) => sum + countConditions(item), 0)
  if (where.kind === 'not') return countConditions(where.item)
  return 1
}

/** Save as a view appears only while a filter, a sort or a summary is on. */
export const hasRefinement = (parts: TableQueryParts): boolean =>
  countConditions(parts.where) > 0 || parts.order.length > 0 || parts.summary !== null

/** Whether the rows shown are fewer than the table's: a filter or a search narrows them. */
export const isNarrowed = (parts: TableQueryParts): boolean =>
  countConditions(parts.where) > 0 || parts.search.trim().length > 0

/** Sorting and hiding columns also change the file, even when every row matches. */
export const offersViewExport = (parts: TableQueryParts): boolean =>
  isNarrowed(parts) || parts.order.length > 0 || parts.summary !== null || parts.hidden.length > 0

const searchOf = (search: string) => {
  const trimmed = search.trim().slice(0, TABLE_QUERY_LIMITS.maxSearchLength)
  return trimmed ? { search: trimmed } : {}
}

/**
 * The query document the parts describe, on the table named `tableKey`. A
 * summary is an aggregate of up to 1,000 groups; rows are a records page of
 * 200, naming only the shown columns when some are hidden. `liveKeys` is the
 * table's live columns in order.
 */
export const buildTableQuery = (tableKey: string, parts: TableQueryParts, liveKeys: readonly string[]): TableQuery => {
  const where = parts.where ? { where: parts.where } : {}
  const order = parts.order.length ? { order: parts.order } : {}
  if (parts.summary) {
    return {
      version: '0', mode: 'aggregate', from: tableKey, ...where, ...searchOf(parts.search),
      dimensions: parts.summary.dimensions, metrics: parts.summary.metrics,
      ...(parts.summary.having ? { having: parts.summary.having } : {}),
      ...order, take: TABLE_QUERY_LIMITS.maxTake,
    }
  }
  const hidden = new Set(parts.hidden)
  const shown = liveKeys.filter((key) => !hidden.has(key))
  const select = hidden.size > 0 && shown.length > 0 ? { select: shown.slice(0, TABLE_QUERY_LIMITS.maxSelect) } : {}
  return {
    version: '0', mode: 'records', from: tableKey, ...select, ...where, ...searchOf(parts.search), ...order,
    take: TABLE_FIXED_LIMITS.gridPageRows,
  }
}

/** The parts a query document describes, with the columns a layout hides. */
export const partsFromQuery = (query: TableQuery, layout?: Pick<TableViewLayout, 'hiddenColumns'>): TableQueryParts => ({
  where: query.where ?? null,
  order: query.order ?? [],
  hidden: layout?.hiddenColumns ?? [],
  summary: query.mode === 'aggregate'
    ? { dimensions: query.dimensions, metrics: query.metrics, ...(query.having ? { having: query.having } : {}) }
    : null,
  search: query.search ?? '',
})

/** What a saved view shows when it is opened; All rows is every row, unsorted. */
export const partsFromView = (view: TableView | null | undefined): TableQueryParts =>
  view ? partsFromQuery(view.query, view.layout) : EMPTY_TABLE_QUERY_PARTS

/** "Update with what is showing": the view's query and hidden columns, from the bar as it is now. */
export const viewUpdateFromParts = (
  view: TableView, tableKey: string, parts: TableQueryParts, liveKeys: readonly string[],
): { query: TableQuery; layout: TableViewLayout } => ({
  query: buildTableQuery(tableKey, { ...parts, hidden: [] }, liveKeys),
  layout: { ...view.layout, hiddenColumns: parts.hidden },
})

/** Whether two sets of parts show the same thing. */
export const sameTableQueryParts = (a: TableQueryParts, b: TableQueryParts): boolean =>
  JSON.stringify({ ...a, search: a.search.trim() }) === JSON.stringify({ ...b, search: b.search.trim() })

/**
 * Save as a view appears only when what is showing differs from the selected
 * tab: on All rows, while a filter, a sort or a summary is on; on a saved
 * view, once its filter, sort, summary or columns were changed since it was
 * opened. A search alone is a lookup, not something to keep.
 */
export const offersSaveView = (parts: TableQueryParts, view: TableView | null | undefined): boolean => {
  if (!view) return hasRefinement(parts)
  const opened = partsFromView(view)
  return !sameTableQueryParts({ ...parts, search: '' }, { ...opened, search: '' })
}
