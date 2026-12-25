import {
  SPREADSHEET_MAX_COLUMNS,
  SPREADSHEET_MAX_ROWS,
  type SpreadsheetEditOperation,
  type SpreadsheetRectangle,
  type SpreadsheetSelection,
} from '@nessie/schemas'
import {
  rangesOverlap,
  remapSheetIndex,
  shiftIndex,
  shiftIntentByEdit,
  structuralEditsFromSummary,
  type SpreadsheetStructuralEdit,
} from '@nessie/spreadsheet'

import { parseStoredSummary } from './person-history.js'

/**
 * Move a typed change across what other people did to the grid since the
 * person looked at it.
 *
 * The browser does this itself after a refusal (`shiftIntents`). An app
 * without an engine cannot, so the server does it before the change runs, with
 * the same arithmetic. What cannot be moved is refused, never applied to the
 * row that happens to be at the old address now.
 */

export type ForeignMove =
  | { kind: 'edits'; edits: SpreadsheetStructuralEdit[] }
  /** Rows changed places by content: nothing says where any one of them went. */
  | { kind: 'reordered'; areas: SpreadsheetRectangle[] }
  /** The grid moved in a way the journal does not describe. */
  | { kind: 'unknown' }

export type StructuralRow = {
  structuralKind: string | null
  sheetIndexes: readonly number[]
  summary: unknown
}

export const foreignMoveOf = (row: StructuralRow): ForeignMove | null => {
  if (!row.structuralKind || row.structuralKind === 'renameSheet') return null
  const stored = parseStoredSummary(row.summary)
  if (!stored) return { kind: 'unknown' }
  if (stored.sheetEdits.length > 0) return { kind: 'edits', edits: stored.sheetEdits }
  if (row.structuralKind === 'sort') return { kind: 'reordered', areas: stored.summary.touched }
  const index = row.sheetIndexes[0]
  if ((row.structuralKind === 'addSheet' || row.structuralKind === 'deleteSheet')
    && index !== undefined && row.sheetIndexes.length === 1) {
    return { kind: 'edits', edits: [{ kind: row.structuralKind, index }] }
  }
  const edits = structuralEditsFromSummary(stored.summary)
  return edits.length > 0 ? { kind: 'edits', edits } : { kind: 'unknown' }
}

const wholeColumns = (range: SpreadsheetSelection): boolean =>
  range.r0 === 1 && range.r1 === SPREADSHEET_MAX_ROWS
const wholeRows = (range: SpreadsheetSelection): boolean =>
  range.c0 === 1 && range.c1 === SPREADSHEET_MAX_COLUMNS

const movesRows = (edit: SpreadsheetStructuralEdit): boolean =>
  edit.kind === 'insertRows' || edit.kind === 'deleteRows' || edit.kind === 'moveRows'
const movesColumns = (edit: SpreadsheetStructuralEdit): boolean =>
  edit.kind === 'insertColumns' || edit.kind === 'deleteColumns' || edit.kind === 'moveColumns'

const shiftRange = (
  sheet: number,
  range: SpreadsheetSelection,
  edit: SpreadsheetStructuralEdit,
): SpreadsheetSelection | null => {
  // A whole column is still a whole column after a row went in.
  if (wholeColumns(range) && movesRows(edit)) return range
  if (wholeRows(range) && movesColumns(edit)) return range
  const shifted = shiftIntentByEdit({ kind: 'rangeClearAll', sheet, range }, edit)
  return shifted && 'range' in shifted ? shifted.range : null
}

/** `count` neighbours from `start`, or null when they did not stay neighbours. */
const shiftLines = (
  start: number,
  count: number,
  edit: SpreadsheetStructuralEdit,
  axis: 'row' | 'column',
): number | null => {
  const first = shiftIndex(start, edit, axis)
  if (first === null) return null
  for (let step = 1; step < count; step++) {
    if (shiftIndex(start + step, edit, axis) !== first + step) return null
  }
  return first
}

const affects = (edit: SpreadsheetStructuralEdit, sheet: number): boolean =>
  'sheet' in edit && edit.sheet === sheet

const shiftWithinSheet = (
  operation: SpreadsheetEditOperation,
  edit: SpreadsheetStructuralEdit,
): SpreadsheetEditOperation | null => {
  switch (operation.kind) {
    case 'setCells': {
      if (!affects(edit, operation.sheet)) return operation
      const width = operation.values.reduce((widest, line) => Math.max(widest, line.length), 0)
      const row = shiftLines(operation.row, operation.values.length, edit, 'row')
      const column = shiftLines(operation.column, width, edit, 'column')
      return row === null || column === null ? null : { ...operation, row, column }
    }
    case 'clear':
    case 'style': {
      if (!affects(edit, operation.sheet)) return operation
      const range = shiftRange(operation.sheet, operation.range, edit)
      return range ? { ...operation, range } : null
    }
    case 'sort': {
      if (!affects(edit, operation.sheet)) return operation
      const range = shiftRange(operation.sheet, operation.range, edit)
      if (!range) return null
      const keys: typeof operation.keys = []
      for (const key of operation.keys) {
        const column = shiftIndex(key.column, edit, 'column')
        if (column === null) return null
        keys.push({ ...key, column })
      }
      return { ...operation, range, keys }
    }
    case 'copy': {
      let next = operation
      if (affects(edit, operation.sheet)) {
        const range = shiftRange(operation.sheet, operation.range, edit)
        if (!range) return null
        next = { ...next, range }
      }
      if (affects(edit, operation.toSheet)) {
        const toRow = shiftIndex(operation.toRow, edit, 'row')
        const toColumn = shiftIndex(operation.toColumn, edit, 'column')
        if (toRow === null || toColumn === null) return null
        next = { ...next, toRow, toColumn }
      }
      return next
    }
    case 'setHidden':
    case 'resize':
    case 'insertLines':
    case 'deleteLines':
    case 'moveLines': {
      if (!affects(edit, operation.sheet)) return operation
      // Only the place of an insertion matters; the lines it adds are new.
      const count = operation.kind === 'insertLines' ? 1 : operation.count
      const start = shiftLines(operation.start, count, edit, operation.axis === 'rows' ? 'row' : 'column')
      return start === null ? null : { ...operation, start }
    }
    default:
      return operation
  }
}

const shiftSheets = (
  operation: SpreadsheetEditOperation,
  edit: SpreadsheetStructuralEdit,
): SpreadsheetEditOperation | null => {
  if (!('sheet' in operation)) return operation
  const sheet = remapSheetIndex(operation.sheet, edit)
  if (sheet === null) return null
  if (operation.kind === 'copy') {
    const toSheet = remapSheetIndex(operation.toSheet, edit)
    return toSheet === null ? null : { ...operation, sheet, toSheet }
  }
  if (operation.kind === 'moveSheet') {
    const to = remapSheetIndex(operation.to, edit)
    return to === null ? null : { ...operation, sheet, to }
  }
  return { ...operation, sheet }
}

/** The rectangles an operation reads or writes, for the "were they sorted" question. */
const areasOf = (operation: SpreadsheetEditOperation): SpreadsheetRectangle[] => {
  switch (operation.kind) {
    case 'setCells': {
      const width = operation.values.reduce((widest, line) => Math.max(widest, line.length), 0)
      return [{
        sheet: operation.sheet,
        r0: operation.row,
        c0: operation.column,
        r1: operation.row + operation.values.length - 1,
        c1: operation.column + width - 1,
      }]
    }
    case 'clear':
    case 'style':
    case 'sort':
      return [{ sheet: operation.sheet, ...operation.range }]
    case 'copy':
      return [
        { sheet: operation.sheet, ...operation.range },
        { sheet: operation.toSheet, r0: operation.toRow, c0: operation.toColumn,
          r1: operation.toRow, c1: operation.toColumn },
      ]
    case 'setHidden':
    case 'resize':
    case 'insertLines':
    case 'deleteLines':
    case 'moveLines': {
      const end = operation.start + operation.count - 1
      return [operation.axis === 'rows'
        ? { sheet: operation.sheet, r0: operation.start, r1: end, c0: 1, c1: SPREADSHEET_MAX_COLUMNS }
        : { sheet: operation.sheet, c0: operation.start, c1: end, r0: 1, r1: SPREADSHEET_MAX_ROWS }]
    }
    default:
      return []
  }
}

const contains = (outer: SpreadsheetSelection, inner: SpreadsheetSelection): boolean =>
  outer.r0 <= inner.r0 && outer.r1 >= inner.r1 && outer.c0 <= inner.c0 && outer.c1 >= inner.c1

/** The operation at its new address, or null when it has none. */
export const rebaseOperation = (
  operation: SpreadsheetEditOperation,
  moves: readonly ForeignMove[],
): SpreadsheetEditOperation | null => {
  let current: SpreadsheetEditOperation | null = operation
  for (const move of moves) {
    if (!current) return null
    if (move.kind === 'unknown') {
      if (current.kind !== 'addSheet') return null
      continue
    }
    if (move.kind === 'reordered') {
      const areas = areasOf(current)
      const hit = move.areas.some((sorted) => areas.some((area) =>
        area.sheet === sorted.sheet && rangesOverlap(area, sorted) && !contains(area, sorted)))
      if (hit) return null
      continue
    }
    for (const edit of move.edits) {
      if (!current) return null
      const within = shiftWithinSheet(current, edit)
      current = within && shiftSheets(within, edit)
    }
  }
  return current
}
