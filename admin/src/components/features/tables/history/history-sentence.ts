import {
  TABLE_FIXED_LIMITS, type TableCellValue, type TableColumn, type TableHistoryEntry, type TablePredicate,
} from '@nessie/schemas'
import { formatCell } from '../grid/cell-format'
import { rowIdsPredicate } from '../grid/row-selection'

// One history entry as a sentence: who, what and when, naming the row by its
// first column. Each sentence is one whole translated phrase in
// `tablesTransfer.json` → `history.*` with placeholders, never English word
// order glued together; `<row>` and `<rows>` mark the part a person presses.
// docs/plans/2026-11-17-team-databases/interface.md → "8. History and Recently deleted"

/** What a sentence needs to name things: columns by id (removed ones too) and rows by their first column. */
export type HistoryNames = {
  column: (columnId: string) => TableColumn | null
  rowName: (rowId: string) => string | null
  actor: string
  locale: string
  yesNo: { yes: string; no: string }
  /** The word for an empty cell, and for a row or column whose name is gone. */
  blank: string
  aRow: string
  aColumn: string
}

/** The rows "Show these rows" filters the grid to: the first 100 by id, or the change's own filter and search. */
export type HistoryRows = { where: TablePredicate; search?: string }

/** What a Restore on the entry puts back. */
export type HistoryRestore = { kind: 'rows'; ids: string[] } | { kind: 'column'; columnId: string }

export type HistorySentence = {
  /** The key under `tablesTransfer:history.change`. */
  key: string
  values: Record<string, string | number>
  /** The row the name opens. */
  rowId?: string
  showRows?: HistoryRows
  restore?: HistoryRestore
}

const cellText = (column: TableColumn | null, value: TableCellValue, names: HistoryNames): string => {
  if (value === null || value === '') return names.blank
  if (!column) return String(value)
  return formatCell(column, value, names.locale, names.yesNo) || names.blank
}

const columnName = (columnId: string | undefined, names: HistoryNames): string =>
  (columnId ? names.column(columnId)?.name : null) ?? names.aColumn

/** The rows an entry names: by id when it kept them, else its filter and search. */
const rowsOf = (entry: TableHistoryEntry): HistoryRows | undefined => {
  if (entry.detail.rowIds && entry.detail.rowIds.length > 0) return { where: rowIdsPredicate(entry.detail.rowIds) }
  if (entry.detail.where) {
    return { where: entry.detail.where, ...(entry.detail.search ? { search: entry.detail.search } : {}) }
  }
  return undefined
}

const fieldChange = (entry: TableHistoryEntry, field: string) => entry.detail.fields?.[field]

const tableSentence = (entry: TableHistoryEntry, names: HistoryNames): HistorySentence => {
  const actor = names.actor
  switch (entry.kind) {
    case 'table.create': return { key: 'tableCreate', values: { actor } }
    case 'table.delete': return { key: 'tableDelete', values: { actor } }
    case 'table.restore': return { key: 'tableRestore', values: { actor } }
    default: {
      const renamed = fieldChange(entry, 'name')
      if (renamed && typeof renamed.after === 'string' && Object.keys(entry.detail.fields ?? {}).length === 1) {
        return { key: 'tableRename', values: { actor, name: renamed.after } }
      }
      return { key: 'tableUpdate', values: { actor } }
    }
  }
}

/**
 * A change to one column. A column whose name is gone (purged after 30 days)
 * takes the sentence of its own, "removed a column", never "the column" with
 * "a column" put in its place.
 */
const columnSentence = (entry: TableHistoryEntry, names: HistoryNames): HistorySentence => {
  const actor = names.actor
  const named = entry.detail.columnId ? names.column(entry.detail.columnId)?.name ?? null : null
  const about = (key: string): HistorySentence => named === null
    ? { key: `${key}Unnamed`, values: { actor } } : { key, values: { actor, column: named } }
  switch (entry.kind) {
    case 'column.add': return about('columnAdd')
    case 'column.restore': return about('columnRestore')
    case 'column.remove': return {
      ...about('columnRemove'),
      ...(entry.restorable && entry.detail.columnId
        ? { restore: { kind: 'column' as const, columnId: entry.detail.columnId } } : {}),
    }
    default: {
      if (!entry.detail.columnId && fieldChange(entry, 'order')) return { key: 'columnOrder', values: { actor } }
      const renamed = fieldChange(entry, 'name')
      if (renamed && typeof renamed.before === 'string' && typeof renamed.after === 'string'
        && Object.keys(entry.detail.fields ?? {}).length === 1) {
        return { key: 'columnRename', values: { actor, before: renamed.before, after: renamed.after } }
      }
      return about('columnUpdate')
    }
  }
}

/** A change to cells: one cell of one row, one row, one column in many rows, or many rows. */
const updateSentence = (entry: TableHistoryEntry, names: HistoryNames): HistorySentence => {
  const actor = names.actor
  const count = entry.rowCount
  const cells = entry.detail.cells ?? []
  const rowIds = new Set(cells.map((cell) => cell.rowId))
  const columnIds = new Set(cells.map((cell) => cell.columnId))
  const onlyRow = count === 1 && rowIds.size === 1 ? [...rowIds][0] : undefined
  if (onlyRow) {
    const row = names.rowName(onlyRow) ?? names.aRow
    const [cell] = cells
    if (cells.length === 1 && cell) {
      const column = names.column(cell.columnId)
      return { key: 'cellChange', rowId: onlyRow, values: { actor, row, column: columnName(cell.columnId, names),
        before: cellText(column, cell.before, names), after: cellText(column, cell.after, names) } }
    }
    return { key: 'rowChange', rowId: onlyRow, values: { actor, row } }
  }
  const showRows = rowsOf(entry)
  const [onlyColumn] = columnIds.size === 1 ? [...columnIds] : []
  if (onlyColumn) {
    return { key: 'columnInRows', values: { actor, column: columnName(onlyColumn, names), count }, showRows }
  }
  return { key: 'rowsChange', values: { actor, count }, showRows }
}

const rowsSentence = (entry: TableHistoryEntry, names: HistoryNames): HistorySentence => {
  const actor = names.actor
  const count = entry.rowCount
  switch (entry.kind) {
    case 'rows.update': return updateSentence(entry, names)
    case 'rows.insert': {
      const [onlyRow] = entry.detail.rowIds ?? []
      if (count === 1 && onlyRow) {
        return { key: 'rowAdd', rowId: onlyRow, values: { actor, row: names.rowName(onlyRow) ?? names.aRow } }
      }
      return { key: 'rowsInsert', values: { actor, count }, showRows: rowsOf(entry) }
    }
    case 'rows.restore': return { key: 'rowsRestore', values: { actor, count }, showRows: rowsOf(entry) }
    case 'import': return { key: 'import', values: { actor, count } }
    default: {
      const ids = entry.detail.rowIds ?? []
      return { key: 'rowsDelete', values: { actor, count },
        ...(entry.restorable && ids.length > 0 ? { restore: { kind: 'rows' as const, ids } } : {}) }
    }
  }
}

/** The sentence for one entry; the drawer renders `key` with `values`, the row name and Show these rows. */
export const historySentence = (entry: TableHistoryEntry, names: HistoryNames): HistorySentence => {
  if (entry.kind.startsWith('table.')) return tableSentence(entry, names)
  if (entry.kind.startsWith('column.')) return columnSentence(entry, names)
  return rowsSentence(entry, names)
}

/** The rows on one page of history that a sentence names by their first column. */
export const namedRowIds = (entries: readonly TableHistoryEntry[]): string[] => {
  const ids = new Set<string>()
  for (const entry of entries) {
    if (entry.rowCount !== 1) continue
    if (entry.kind === 'rows.update') {
      const rows = new Set((entry.detail.cells ?? []).map((cell) => cell.rowId))
      if (rows.size === 1) ids.add([...rows][0] as string)
    }
    if (entry.kind === 'rows.insert' && entry.detail.rowIds?.[0]) ids.add(entry.detail.rowIds[0])
  }
  return [...ids].slice(0, TABLE_FIXED_LIMITS.maxExampleRowIds)
}
