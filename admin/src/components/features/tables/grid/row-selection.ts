import {
  TABLE_FIXED_LIMITS, TABLE_QUERY_LIMITS,
  type TablePredicate, type TableWriteRowsRequest,
} from '@nessie/schemas'
import type { GridColumn } from './column-types'

// Rows picked in the gutter, and the one write that deletes them: by id for
// rows a person ticked, by filter (`deleteWhere` with the count shown) for
// "every row this filter matches". docs/plans/2026-11-17-team-databases/interface.md → "3. A table"

/** Ticked rows by id, or every row the bar's filter and search match. */
export type RowSelection =
  | { kind: 'ids'; ids: ReadonlySet<string> }
  | { kind: 'all'; count: number }

export const NO_SELECTION: RowSelection = { kind: 'ids', ids: new Set() }

export const selectionCount = (selection: RowSelection): number =>
  selection.kind === 'all' ? selection.count : selection.ids.size

/** Above this many rows a delete asks first. */
export const DELETE_ASKS_ABOVE = 50

export const toggleRow = (selection: RowSelection, id: string, loadedIds: readonly string[]): RowSelection => {
  const ids = new Set(selection.kind === 'all' ? loadedIds : selection.ids)
  if (ids.has(id)) ids.delete(id)
  else ids.add(id)
  return { kind: 'ids', ids }
}

/**
 * Search as a condition a filter write can carry: any text column contains
 * the words, whatever the capitals. It is what `search` does on a read; null
 * when the table has no text column or too many to name in one group.
 */
export const searchPredicate = (search: string, columns: readonly GridColumn[]): TablePredicate | null => {
  const words = search.trim().slice(0, TABLE_QUERY_LIMITS.maxSearchLength)
  if (!words) return null
  const text = columns.filter((column) => column.kind === 'text')
  if (text.length === 0 || text.length > TABLE_QUERY_LIMITS.maxBooleanItems) return null
  const items: TablePredicate[] = text.map((column) => ({
    kind: 'predicate', field: column.key, op: 'contains', value: words, caseInsensitive: true,
  }))
  return items.length === 1 ? items[0] as TablePredicate : { kind: 'or', items }
}

/** Every live row: the condition a filter write needs when nothing narrows the rows. */
const EVERY_ROW: TablePredicate = { kind: 'predicate', field: 'id', op: 'isNotNull' }

/** The filter and the search as one condition; null when the search cannot be said as one. */
export const matchingPredicate = (
  where: TablePredicate | null, search: string, columns: readonly GridColumn[],
): TablePredicate | null => {
  const searching = search.trim() !== ''
  const searched = searching ? searchPredicate(search, columns) : null
  if (searching && !searched) return null
  const parts = [where, searched].filter((part): part is TablePredicate => part !== null)
  if (parts.length === 0) return EVERY_ROW
  return parts.length === 1 ? parts[0] as TablePredicate : { kind: 'and', items: parts }
}

/**
 * The delete a selection asks for. Ticked rows go by id, in calls of at most
 * 500; every matching row goes in one `deleteWhere` carrying the count the
 * person was shown, so a table that changed meanwhile refuses rather than
 * deleting more.
 */
export const deleteRequests = (input: {
  selection: RowSelection
  tableKey: string
  where: TablePredicate | null
  search: string
  columns: readonly GridColumn[]
}): TableWriteRowsRequest[] | null => {
  const { selection, tableKey } = input
  if (selection.kind === 'all') {
    const where = matchingPredicate(input.where, input.search, input.columns)
    if (!where || selection.count > TABLE_FIXED_LIMITS.maxRowsPerFilterWrite) return null
    return [{ table: tableKey, mode: 'deleteWhere', where, expectedCount: selection.count }]
  }
  const ids = [...selection.ids]
  if (ids.length === 0) return []
  const requests: TableWriteRowsRequest[] = []
  for (let start = 0; start < ids.length; start += TABLE_FIXED_LIMITS.maxRowsPerWrite) {
    const end = start + TABLE_FIXED_LIMITS.maxRowsPerWrite
    requests.push({ table: tableKey, mode: 'delete', ids: ids.slice(start, end) })
  }
  return requests
}

/** Putting deleted rows back, for Undo: by id, in calls of at most 500. */
export const restoreRequests = (tableKey: string, ids: readonly string[]): TableWriteRowsRequest[] => {
  const requests: TableWriteRowsRequest[] = []
  for (let start = 0; start < ids.length; start += TABLE_FIXED_LIMITS.maxRowsPerWrite) {
    const end = start + TABLE_FIXED_LIMITS.maxRowsPerWrite
    requests.push({ table: tableKey, mode: 'restore', ids: ids.slice(start, end) })
  }
  return requests
}

/** "Show these rows": the rows a refusal or a preview named, the first 100. */
export const rowIdsPredicate = (ids: readonly string[]): TablePredicate =>
  ({ kind: 'predicate', field: 'id', op: 'in', values: ids.slice(0, TABLE_QUERY_LIMITS.maxInValues) })
