import type { TableCellValue, TableRow } from '@nessie/schemas'
import type { GridColumn } from './column-types'
import { parseCellInput } from './cell-format'
import type { GridCell } from './grid-keys'

// Copy and paste of one cell, and of a block of cells into existing rows, in
// the tab-separated form spreadsheets put on the clipboard.

/**
 * A clipboard's text as rows of cells. Cells are split by tabs and rows by line
 * breaks; a cell in double quotes may hold tabs, line breaks and `""` for a
 * quote, as a spreadsheet writes it. The last line break is not a row.
 */
export const parseClipboardBlock = (text: string): string[][] => {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let atCellStart = true
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1 }
      else if (char === '"') quoted = false
      else cell += char
      continue
    }
    if (char === '"' && atCellStart) { quoted = true; atCellStart = false; continue }
    if (char === '\t') { row.push(cell); cell = ''; atCellStart = true; continue }
    if (char === '\r' && text[index + 1] === '\n') continue
    if (char === '\n' || char === '\r') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      atCellStart = true
      continue
    }
    cell += char
    atCellStart = false
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row) }
  return rows
}

const quoteCell = (text: string): string => /[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text

/** A block of cells' text for the clipboard, the way a spreadsheet reads it back. */
export const blockToClipboard = (block: string[][]): string =>
  block.map((row) => row.map(quoteCell).join('\t')).join('\n')

export type PastePlan = {
  /** One update per row the block lands on, with that row's version. */
  rows: Array<{ id: string; values: Record<string, TableCellValue>; ifVersion: number }>
  /** Cells whose text does not fit its column, left as they were. */
  skipped: number
  /** Cells that fell past the last row shown or the last column; a paste never adds rows. */
  outside: number
}

/**
 * Where a pasted block lands: from the selected cell, rightwards and down,
 * into the rows and columns already on screen. A block of one cell pasted
 * over a selected block fills every selected cell with it.
 */
export const planPaste = (input: {
  block: string[][]
  at: GridCell
  /** The size of the selected block, for filling it with one value. */
  fill?: { rows: number; cols: number }
  rows: readonly TableRow[]
  columns: readonly GridColumn[]
  locale: string
  yesNo: { yes: string; no: string }
}): PastePlan => {
  const { at, columns, locale, rows, yesNo } = input
  const single = input.block.length === 1 && input.block[0]?.length === 1
  const block = single && input.fill && (input.fill.rows > 1 || input.fill.cols > 1)
    ? Array.from({ length: input.fill.rows }, () => Array.from({ length: input.fill?.cols ?? 1 },
      () => input.block[0]?.[0] ?? ''))
    : input.block
  const updates = new Map<string, PastePlan['rows'][number]>()
  let skipped = 0
  let outside = 0
  block.forEach((cells, rowOffset) => {
    const row = rows[at.row + rowOffset]
    cells.forEach((text, colOffset) => {
      const column = columns[at.col + colOffset]
      if (!row || !column) { outside += 1; return }
      const parsed = parseCellInput(column, text, locale, yesNo)
      if (!parsed.ok) { skipped += 1; return }
      const update = updates.get(row.id) ?? { id: row.id, values: {}, ifVersion: row.version }
      update.values[column.key] = parsed.value
      updates.set(row.id, update)
    })
  })
  return { rows: [...updates.values()], skipped, outside }
}
