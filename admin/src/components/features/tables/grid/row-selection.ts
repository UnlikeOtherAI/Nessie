import {
  TABLE_FIXED_LIMITS, TABLE_QUERY_LIMITS,
  type TablePredicate, type TableWriteRowsRequest,
} from '@nessie/schemas'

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

/** Every live row: the condition a filter write needs when nothing narrows the rows. */
const EVERY_ROW: TablePredicate = { kind: 'predicate', field: 'id', op: 'isNotNull' }

/**
 * What a write by filter carries for the rows the bar shows: the filter (every
 * live row when there is none) and the search, which the write matches exactly
 * as the read did.
 */
export type FilterTarget = { where: TablePredicate; search?: string }

export const filterTarget = (where: TablePredicate | null, search: string): FilterTarget => {
  const words = search.trim().slice(0, TABLE_QUERY_LIMITS.maxSearchLength)
  return { where: where ?? EVERY_ROW, ...(words ? { search: words } : {}) }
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
}): TableWriteRowsRequest[] | null => {
  const { selection, tableKey } = input
  if (selection.kind === 'all') {
    if (selection.count > TABLE_FIXED_LIMITS.maxRowsPerFilterWrite) return null
    return [{ table: tableKey, mode: 'deleteWhere', ...filterTarget(input.where, input.search),
      expectedCount: selection.count }]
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

type RestoreRows = Extract<TableWriteRowsRequest, { mode: 'restore' }>

/** Putting deleted rows back, for Undo: by id, in calls of at most 500. */
export const restoreRequests = (tableKey: string, ids: readonly string[]): RestoreRows[] => {
  const requests: RestoreRows[] = []
  for (let start = 0; start < ids.length; start += TABLE_FIXED_LIMITS.maxRowsPerWrite) {
    const end = start + TABLE_FIXED_LIMITS.maxRowsPerWrite
    requests.push({ table: tableKey, mode: 'restore', ids: ids.slice(start, end) })
  }
  return requests
}

/** "Show these rows": the rows a refusal or a preview named, the first 100. */
export const rowIdsPredicate = (ids: readonly string[]): TablePredicate =>
  ({ kind: 'predicate', field: 'id', op: 'in', values: ids.slice(0, TABLE_QUERY_LIMITS.maxInValues) })
