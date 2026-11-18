import { TABLE_FIXED_LIMITS, type TableLimits } from '@nessie/schemas'

import { pointer, refuse } from '../catalog/refusal.js'
import { cellText, isEmptyRow } from './cells.js'
import { readingSource, type TableImportCell, type TableImportSource } from './source.js'

// One pass over a file: its sheets, its heading row, the rows it holds and
// the first of them as a sample. Preview and start both read the file this
// way, so start checks the headings the file has, never the ones a caller
// sends back. The heading row is the first row with anything in it; rows
// with nothing in them are passed over and not counted. A file read without
// a heading row has none: every row is data, and its columns are known only
// by their place, as many as its widest row holds.

export type SourceScan = {
  sheets: string[]
  /** The sheet read, for a workbook. */
  sheet: string | null
  /** The file's headings, or for a file without a heading row one empty heading per column. */
  headings: string[]
  firstRowIsHeadings: boolean
  sample: (readonly TableImportCell[])[]
  rowCount: number
}

/** The sheet a request names, or a workbook's first; a delimited file has none. */
const sheetOf = async (source: TableImportSource, requested: string | undefined) => {
  if (source.reference.format !== 'xlsx') {
    if (requested !== undefined) throw refuse('invalid_document', pointer('sheet'), 'A CSV file has no sheets.')
    return { sheets: [], sheet: null }
  }
  const sheets = await readingSource(() => source.sheets())
  const sheet = requested ?? sheets[0]
  if (sheet === undefined) throw refuse('unreadable_file', '', 'This workbook has no sheets.')
  if (!sheets.includes(sheet)) {
    throw refuse('invalid_document', pointer('sheet'), 'This workbook has no sheet with that name.',
      { alternatives: sheets.slice(0, 400).map((name) => name.slice(0, 200)) })
  }
  return { sheets, sheet }
}

/** Trailing empty headings are not columns: a spreadsheet often reports a wider row than it holds. */
const headingsOf = (cells: readonly TableImportCell[]): string[] => {
  const headings = cells.map((cell) => cellText(cell).trim())
  while (headings.length > 0 && headings.at(-1) === '') headings.pop()
  return headings
}

/**
 * Every row of the sheet that holds anything and is not the heading row, with
 * the row number in the file. Answers the headings when the first row is them.
 */
export async function* dataRows(
  source: TableImportSource, sheet: string | null, firstRowIsHeadings: boolean,
): AsyncGenerator<{ number: number; cells: readonly TableImportCell[] }, string[] | null> {
  let number = 0
  let headings: string[] | null = null
  const rows = source.rows(sheet)[Symbol.asyncIterator]()
  try {
    for (;;) {
      const next = await readingSource(() => rows.next())
      if (next.done) return headings
      number += 1
      if (isEmptyRow(next.value)) continue
      if (firstRowIsHeadings && headings === null) {
        headings = headingsOf(next.value)
        continue
      }
      yield { number, cells: next.value }
    }
  } finally {
    // A reader that was stopped early closes its file.
    await rows.return?.()
  }
}

/** Read the whole file once: its headings, how many rows it holds, and the first `sampleRows` of them. */
export const scanSource = async (
  source: TableImportSource, requestedSheet: string | undefined, limits: TableLimits,
  options: { sampleRows?: number; firstRowIsHeadings?: boolean } = {},
): Promise<SourceScan> => {
  const { sheets, sheet } = await sheetOf(source, requestedSheet)
  const firstRowIsHeadings = options.firstRowIsHeadings ?? true
  const sampleRows = options.sampleRows ?? TABLE_FIXED_LIMITS.importSampleRows
  const sample: (readonly TableImportCell[])[] = []
  let rowCount = 0
  let width = 0
  const rows = dataRows(source, sheet, firstRowIsHeadings)
  let next = await rows.next()
  while (!next.done) {
    rowCount += 1
    if (!firstRowIsHeadings) width = Math.max(width, headingsOf(next.value.cells).length)
    if (sample.length < sampleRows) sample.push(next.value.cells)
    next = await rows.next()
  }
  const headings = firstRowIsHeadings ? next.value : Array.from({ length: width }, () => '')
  if (headings === null || headings.length === 0) {
    throw refuse('unreadable_file', '', firstRowIsHeadings
      ? 'The file has no heading row. Put the column names in its first row.'
      : 'The file has no rows with anything in them.')
  }
  if (headings.length > limits.maxColumns) {
    throw refuse('limit_columns', '',
      `This file has ${headings.length} columns; a table holds at most ${limits.maxColumns}.`,
      { count: headings.length })
  }
  return { sheets, sheet, headings, firstRowIsHeadings, sample, rowCount }
}

/** An import that would pass a table's row limit, refused with the count. */
export const tooManyRows = (rows: number, maxRows: number, existing = 0) => refuse('import_too_many_rows', '',
  existing > 0
    ? `This file has ${rows.toLocaleString('en')} rows and the table already holds `
      + `${existing.toLocaleString('en')}; a table holds at most ${maxRows.toLocaleString('en')}.`
    : `This file has ${rows.toLocaleString('en')} rows; a table holds at most ${maxRows.toLocaleString('en')}.`,
  { count: rows })
