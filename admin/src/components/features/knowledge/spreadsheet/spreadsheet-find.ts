// Client-side find over the mounted model.
//
// The pane searches the browser's own workbook — no round trip, so typing is
// instant (20 000 cells read in 12 ms on the spike box). Only *replace* goes
// through the route, so the change lands in the journal like any other batch.
import type { Model } from '@ironcalc/wasm'
import { columnIndexToLabel, SPREADSHEET_MAX_COLUMNS, type SpreadsheetSelection } from '@nessie/schemas'

export type FindOptions = {
  /** Search the formula text rather than the displayed value. */
  inFormulas: boolean
  matchCase: boolean
  query: string
  /** The pattern is a regular expression rather than a literal. */
  regex: boolean
  scope: 'range' | 'sheet' | 'workbook'
  selection?: SpreadsheetSelection
  /** The cell must equal the pattern, not merely contain it. */
  wholeCell: boolean
}

export type FindMatch = {
  a1: string
  column: number
  row: number
  sheet: number
  sheetName: string
  text: string
}

/** The plan's cap: a find box is a navigator, not a report. */
export const MAX_MATCHES = 200

export type FindRows = ReadonlyMap<number, readonly number[]>

/**
 * Wasm has no sheet dimensions. getRowsWithData is per column, so scanning
 * column A alone skips any row without a label there. Gather each populated
 * row once, in the same order as the server. Yield between groups of columns
 * so the panel can let the browser paint and cancel a superseded scan.
 */
export function* indexFindRows(
  model: Model, sheets: readonly number[], range?: SpreadsheetSelection,
): Generator<void, FindRows> {
  const index = new Map<number, number[]>()
  for (const sheet of sheets) {
    const rows = new Set<number>()
    const last = range?.c1 ?? SPREADSHEET_MAX_COLUMNS
    for (let column = range?.c0 ?? 1; column <= last; column++) {
      for (const row of model.getRowsWithData(sheet, column)) {
        if (!range || (row >= range.r0 && row <= range.r1)) rows.add(row)
      }
      if (column % 32 === 0) yield
    }
    index.set(sheet, [...rows].sort((a, b) => a - b))
  }
  return index
}

export function readFindRows(scan: ReturnType<typeof indexFindRows>): FindRows
export function readFindRows(scan: ReturnType<typeof indexFindRows>, deadline: number): FindRows | undefined
export function readFindRows(scan: ReturnType<typeof indexFindRows>, deadline?: number): FindRows | undefined {
  do {
    const next = scan.next()
    if (next.done) return next.value
  } while (deadline === undefined || performance.now() < deadline)
  return undefined
}

/**
 * Builds the matcher. A malformed user regex is a typing state, not an error
 * screen, so it returns null and the caller shows "not a valid pattern".
 */
export const buildMatcher = (options: FindOptions): ((value: string) => boolean) | null => {
  if (!options.query) return null
  if (!options.regex) {
    if (options.wholeCell) {
      return options.matchCase
        ? (value) => value === options.query
        : (value) => value.toLowerCase() === options.query.toLowerCase()
    }
    return options.matchCase
      ? (value) => value.includes(options.query)
      : (value) => value.toLowerCase().includes(options.query.toLowerCase())
  }
  try {
    const source = options.wholeCell ? `^(?:${options.query})$` : options.query
    const pattern = new RegExp(source, options.matchCase ? 'u' : 'iu')
    return (value) => pattern.test(value)
  } catch {
    return null
  }
}

/** `undefined` means the pattern itself is not usable yet. */
export const findInModel = (
  model: Model,
  sheets: { index: number; name: string }[],
  activeSheet: number,
  options: FindOptions,
  index?: FindRows,
  limit = MAX_MATCHES,
): FindMatch[] | undefined => {
  const matcher = buildMatcher(options)
  if (!matcher) return options.query ? undefined : []

  const searched = options.scope === 'workbook'
    ? sheets
    : sheets.filter((sheet) => sheet.index === activeSheet)
  const range = options.scope === 'range' ? options.selection : undefined
  const rows = index ?? readFindRows(indexFindRows(model, searched.map(sheet => sheet.index), range))
  const matches: FindMatch[] = []

  for (const sheet of searched) {
    for (const row of rows.get(sheet.index) ?? []) {
      for (const column of model.getColumnsWithData(sheet.index, row).sort()) {
        if (range && (column < range.c0 || column > range.c1)) continue
        const text = options.inFormulas
          ? model.getCellContent(sheet.index, row, column)
          : model.getFormattedCellValue(sheet.index, row, column)
        if (!text || !matcher(text)) continue
        matches.push({
          a1: `${columnIndexToLabel(column)}${row}`,
          column,
          row,
          sheet: sheet.index,
          sheetName: sheet.name,
          text,
        })
        if (matches.length >= limit) return matches
      }
    }
  }
  return matches
}
