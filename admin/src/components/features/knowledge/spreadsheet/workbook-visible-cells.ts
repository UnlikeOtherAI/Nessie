import type { Model } from '@ironcalc/wasm'
import { SPREADSHEET_MAX_COLUMNS, SPREADSHEET_MAX_ROWS } from '@nessie/schemas'
import { HEADER_COLUMN_WIDTH, HEADER_ROW_HEIGHT } from './spreadsheet-geometry'

export type WorkbookViewport = { left: number; top: number; right: number; bottom: number }

/** Only the grid's intersection with its host and browser viewport is readable. */
export const workbookViewport = (host: HTMLElement): WorkbookViewport | null => {
  const container = host.querySelector('.ic-worksheet-sheet-container')
  const canvas = host.querySelector('.ic-worksheet-sheet-canvas')
  if (!container || !canvas) return null
  const frame = container.getBoundingClientRect()
  const grid = canvas.getBoundingClientRect()
  const parent = host.getBoundingClientRect()
  const document = host.ownerDocument.documentElement
  const left = Math.max(grid.left, parent.left, 0) - frame.left
  const top = Math.max(grid.top, parent.top, 0) - frame.top
  const right = Math.min(grid.right, parent.right, document.clientWidth) - frame.left
  const bottom = Math.min(grid.bottom, parent.bottom, document.clientHeight) - frame.top
  return right > left && bottom > top ? { left, top, right, bottom } : null
}

const visibleAxis = (input: {
  start: number; frozen: number; minimum: number; maximum: number; header: number; limit: number
  size: (index: number) => number
}): number[] => {
  const result: number[] = []
  let offset = input.header
  let scanned = 0
  const visit = (index: number) => {
    const size = input.size(index)
    // Hidden rows and columns have zero size. They never acquire a visible ref.
    if (size > 0 && offset >= input.minimum && offset + size <= input.maximum) result.push(index)
    offset += Math.max(0, size)
    scanned += 1
  }
  for (let index = 1; index <= input.frozen && offset < input.maximum && scanned < 20_000; index++) visit(index)
  for (let index = Math.max(input.start, input.frozen + 1);
    index <= input.limit && offset < input.maximum && scanned < 20_000; index++) visit(index)
  return result
}

/** Frozen and scrolled bands share the same geometry as the rendered worksheet. */
export const visibleWorkbookCells = (model: Model, viewport: WorkbookViewport) => {
  const view = model.getSelectedView()
  const rows = visibleAxis({ start: view.top_row, frozen: model.getFrozenRowsCount(view.sheet),
    minimum: Math.max(viewport.top, HEADER_ROW_HEIGHT), maximum: viewport.bottom, header: HEADER_ROW_HEIGHT,
    limit: SPREADSHEET_MAX_ROWS, size: (row) => model.getRowHeight(view.sheet, row) })
  const columns = visibleAxis({ start: view.left_column, frozen: model.getFrozenColumnsCount(view.sheet),
    minimum: Math.max(viewport.left, HEADER_COLUMN_WIDTH), maximum: viewport.right, header: HEADER_COLUMN_WIDTH,
    limit: SPREADSHEET_MAX_COLUMNS, size: (column) => model.getColumnWidth(view.sheet, column) })
  return { rows, columns }
}
