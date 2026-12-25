import {
  SPREADSHEET_LIMITS,
  SPREADSHEET_MAX_COLUMNS,
  SPREADSHEET_MAX_ROWS,
  selectionCellCount,
  type SpreadsheetCellLook,
  type SpreadsheetEditView,
  type SpreadsheetLayout,
  type SpreadsheetLineRun,
  type SpreadsheetWindow,
  type SpreadsheetWindowCell,
} from '@nessie/schemas'
import { usedRange, type SpreadsheetCellStyle } from '@nessie/spreadsheet'

import { withSpreadsheetAtHead, type SpreadsheetRef } from './agent-reads.js'
import { invalidRequest, tooLarge } from './errors.js'
import type { SpreadsheetWorkbook } from './engine.js'
import { historyFlags } from './person-history.js'
import type { SpreadsheetServiceDeps } from './deps.js'

/**
 * What a client without an engine needs to draw a sheet: the layout once, and
 * the cells of whatever rectangle is on screen.
 *
 * Both are sparse. An empty cell with the plain look is not sent, looks are
 * sent once and named by index, and only lines whose size is not the default
 * are listed. A window of a thousand cells is then a few kilobytes, which is
 * what lets the app read one for every screenful of scrolling.
 */

/** Past these a sheet still opens; a line resized further out draws at the default size. */
const LAYOUT_SCAN_ROWS = 50_000
const LAYOUT_SCAN_COLUMNS = 1_000

type RawBorder = { style?: string; color?: unknown }

/** The sheet's plain look, read off its last cell, which nobody has ever styled. */
const plainStyleOf = (workbook: SpreadsheetWorkbook, sheet: number): SpreadsheetCellStyle =>
  workbook.model.cellStyle(sheet, SPREADSHEET_MAX_ROWS, SPREADSHEET_MAX_COLUMNS)

const lookOf = (
  workbook: SpreadsheetWorkbook,
  style: SpreadsheetCellStyle,
  plain: SpreadsheetCellStyle,
): SpreadsheetCellLook => {
  const color = (value: unknown): string | null => {
    if (value === undefined || value === null || value === '') return null
    return workbook.native.resolveColor(value) || null
  }
  const look: SpreadsheetCellLook = {}
  const font = style.font ?? {}
  if (font.b) look.bold = true
  if (font.i) look.italic = true
  if (font.u) look.underline = true
  if (font.strike) look.strike = true
  if (font.sz !== undefined && font.sz !== plain.font?.sz) look.fontSize = font.sz
  const fontColor = color(font.color)
  if (fontColor && fontColor !== color(plain.font?.color)) look.fontColor = fontColor
  // Written as `fill.fg_color`, reported as `fill.color`.
  const fill = style.fill as { color?: unknown; fg_color?: unknown } | undefined
  const background = color(fill?.color ?? fill?.fg_color)
  if (background) look.background = background
  const alignment = style.alignment
  if (alignment?.horizontal && alignment.horizontal !== 'general') look.hAlign = alignment.horizontal
  if (alignment?.vertical && alignment.vertical !== 'bottom') look.vAlign = alignment.vertical
  if (alignment?.wrap_text) look.wrap = true
  if (style.num_fmt && style.num_fmt.toLowerCase() !== 'general') look.numberFormat = style.num_fmt
  const border = style['border'] as Record<string, RawBorder | undefined> | undefined
  const borders: NonNullable<SpreadsheetCellLook['borders']> = {}
  for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
    const item = border?.[edge]
    if (item?.style) borders[edge] = { style: item.style, color: color(item.color) }
  }
  if (Object.keys(borders).length > 0) look.borders = borders
  return look
}

const typeOf = (code: number): SpreadsheetWindowCell['type'] => {
  if (code === 1) return 'number'
  if (code === 4) return 'boolean'
  if (code === 16) return 'error'
  return 'text'
}

type SeenCell = { cell: SpreadsheetWindowCell; look: SpreadsheetCellLook | null; key: string }

const EMPTY_KEY = ''

const assertView = (workbook: SpreadsheetWorkbook, view: SpreadsheetEditView): void => {
  if (view.sheet >= workbook.model.sheets().length) {
    throw invalidRequest('That sheet does not exist', { sheet: view.sheet })
  }
  const cells = selectionCellCount(view.range)
  if (cells > SPREADSHEET_LIMITS.maxCellsPerRead) {
    throw tooLarge(`That window is ${cells} cells, over the read limit`, {
      cells,
      cap: SPREADSHEET_LIMITS.maxCellsPerRead,
    })
  }
}

/** Every cell of the window that is not empty and plain, by address. */
export const seeWindow = (
  workbook: SpreadsheetWorkbook,
  view: SpreadsheetEditView,
): Map<string, SeenCell> => {
  assertView(workbook, view)
  const { model } = workbook
  const plain = plainStyleOf(workbook, view.sheet)
  const plainKey = JSON.stringify(plain)
  const looks = new Map<string, SpreadsheetCellLook | null>([[plainKey, null]])
  const seen = new Map<string, SeenCell>()
  for (let row = view.range.r0; row <= view.range.r1; row++) {
    for (let column = view.range.c0; column <= view.range.c1; column++) {
      const style = model.cellStyle(view.sheet, row, column)
      const styleKey = JSON.stringify(style)
      let look = looks.get(styleKey)
      if (look === undefined) {
        const read = lookOf(workbook, style, plain)
        look = Object.keys(read).length > 0 ? read : null
        looks.set(styleKey, look)
      }
      const content = model.cellContent(view.sheet, row, column) ?? ''
      // A formula that spills fills its neighbours with values they do not hold.
      const value = model.formattedValue(view.sheet, row, column) ?? ''
      if (content === '' && value === '' && !look) continue
      const cell: SpreadsheetWindowCell = {
        row,
        column,
        value,
        ...(content !== value ? { content } : {}),
        type: content === '' && value === '' ? 'empty' : typeOf(model.cellType(view.sheet, row, column)),
      }
      seen.set(`${row}:${column}`, { cell, look, key: JSON.stringify([cell, look]) })
    }
  }
  return seen
}

const windowFrom = (
  headSeq: number,
  view: SpreadsheetEditView,
  seen: Iterable<Pick<SeenCell, 'cell' | 'look'>>,
): SpreadsheetWindow => {
  const looks: SpreadsheetCellLook[] = []
  const indexes = new Map<string, number>()
  const cells: SpreadsheetWindowCell[] = []
  for (const { cell, look } of seen) {
    if (!look) {
      cells.push(cell)
      continue
    }
    const key = JSON.stringify(look)
    let index = indexes.get(key)
    if (index === undefined) {
      index = looks.push(look) - 1
      indexes.set(key, index)
    }
    cells.push({ ...cell, look: index })
  }
  return { headSeq, sheet: view.sheet, range: view.range, cells, looks }
}

/** Only the cells of the window that are not what they were. */
export const changedWindow = (
  headSeq: number,
  view: SpreadsheetEditView,
  before: ReadonlyMap<string, SeenCell>,
  after: ReadonlyMap<string, SeenCell>,
): SpreadsheetWindow => {
  const changed: Pick<SeenCell, 'cell' | 'look'>[] = []
  for (const [address, now] of after) {
    if (now.key !== (before.get(address)?.key ?? EMPTY_KEY)) changed.push(now)
  }
  for (const [address, was] of before) {
    if (after.has(address)) continue
    // Said out loud: the client has to blank a cell it is showing.
    changed.push({
      cell: { row: was.cell.row, column: was.cell.column, value: '', type: 'empty' },
      look: null,
    })
  }
  return windowFrom(headSeq, view, changed)
}

export const readSpreadsheetWindow = (
  deps: SpreadsheetServiceDeps,
  input: SpreadsheetRef & SpreadsheetEditView,
): Promise<SpreadsheetWindow> =>
  withSpreadsheetAtHead(deps, input, (workbook, head) =>
    windowFrom(Number(head.headSeq), { sheet: input.sheet, range: input.range }, seeWindow(workbook, input).values()))

const lineRuns = (
  count: number,
  usual: number,
  sizeOf: (line: number) => number,
): SpreadsheetLineRun[] => {
  const runs: SpreadsheetLineRun[] = []
  for (let line = 1; line <= count; line++) {
    const size = sizeOf(line)
    if (size === usual) continue
    const last = runs[runs.length - 1]
    if (last && last.end === line - 1 && last.size === size) last.end = line
    else runs.push({ start: line, end: line, size })
  }
  return runs
}

export const readSpreadsheetLayout = async (
  deps: SpreadsheetServiceDeps,
  input: SpreadsheetRef & { sheet?: number; canWrite: boolean; actorId: string },
): Promise<SpreadsheetLayout> => {
  const layout = await withSpreadsheetAtHead(deps, input, (workbook, head) => {
    const { model } = workbook
    const sheets = model.sheets().map((sheet, index) => {
      const color: unknown = sheet.color
      return {
        index,
        name: sheet.name,
        hidden: (sheet.state ?? 'visible') !== 'visible',
        color: color === undefined || color === null || color === ''
          ? null
          : workbook.native.resolveColor(color) || null,
      }
    })
    const visible = sheets.findIndex((sheet) => !sheet.hidden)
    const sheet = input.sheet ?? Math.max(visible, 0)
    if (sheet >= sheets.length) throw invalidRequest('That sheet does not exist', { sheet })
    const used = usedRange(model, sheet)
    const extent = { rows: used?.r1 ?? 0, columns: used?.c1 ?? 0 }
    const defaultSize = {
      row: model.rowHeight(sheet, SPREADSHEET_MAX_ROWS),
      column: model.columnWidth(sheet, SPREADSHEET_MAX_COLUMNS),
    }
    return {
      headSeq: Number(head.headSeq),
      sheets,
      sheet,
      extent,
      frozen: { rows: model.frozenRowsCount(sheet), columns: model.frozenColumnsCount(sheet) },
      defaultSize,
      defaultFontSize: plainStyleOf(workbook, sheet).font?.sz ?? 13,
      rowSizes: lineRuns(
        Math.min(Math.max(extent.rows, 200), LAYOUT_SCAN_ROWS),
        defaultSize.row,
        (row) => model.rowHeight(sheet, row),
      ),
      columnSizes: lineRuns(
        Math.min(Math.max(extent.columns, 100), LAYOUT_SCAN_COLUMNS),
        defaultSize.column,
        (column) => model.columnWidth(sheet, column),
      ),
    }
  })
  return {
    ...layout,
    canWrite: input.canWrite,
    ...(input.canWrite
      ? await historyFlags(deps.prisma, input.pageId, input.actorId)
      : { canUndo: false, canRedo: false }),
  }
}

const MAX_COLUMN_VALUES = 2_000

/** The different values one column shows, for a filter's list. In the order they first appear. */
export const readSpreadsheetColumnValues = (
  deps: SpreadsheetServiceDeps,
  input: SpreadsheetRef & { sheet: number; column: number; firstRow: number; lastRow: number },
): Promise<{ values: string[]; hasBlanks: boolean; truncated: boolean }> =>
  withSpreadsheetAtHead(deps, input, (workbook) => {
    const { model } = workbook
    if (input.sheet >= model.sheets().length) throw invalidRequest('That sheet does not exist', { sheet: input.sheet })
    const last = Math.min(input.lastRow, usedRange(model, input.sheet)?.r1 ?? 0)
    const values = new Set<string>()
    let hasBlanks = false
    for (let row = input.firstRow; row <= last; row++) {
      const value = model.formattedValue(input.sheet, row, input.column) ?? ''
      if (value === '') hasBlanks = true
      else values.add(value)
      if (values.size > MAX_COLUMN_VALUES) break
    }
    const all = [...values]
    return { values: all.slice(0, MAX_COLUMN_VALUES), hasBlanks, truncated: all.length > MAX_COLUMN_VALUES }
  })
