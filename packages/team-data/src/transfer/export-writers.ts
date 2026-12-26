import { createWriteStream, type WriteStream } from 'node:fs'
import { once } from 'node:events'

import ExcelJS from 'exceljs'
import { neutralizeCsvText, type TableCellValue, type TableColumnKind } from '@nessie/schemas'

// The two files an export writes, row by row, to a file on disk. CSV keeps
// every value as the text the table serves; Excel writes decimals and whole
// numbers as numbers, dates and times as dates, yes/no as booleans. An empty
// cell is empty in both. docs/plans/2026-11-17-team-databases/data-and-queries.md → "Export"

export type ExportCell = { kind: TableColumnKind; value: TableCellValue }

export type ExportWriter = {
  header: (names: readonly string[]) => Promise<void>
  row: (cells: readonly ExportCell[]) => Promise<void>
  end: () => Promise<void>
  /** Close the file after a failure; what was written is discarded by the caller. */
  abort: () => void
}

const BOM = '﻿'
const NEEDS_QUOTES = /[",\r\n]|^\s|\s$/

const NON_TEXT_CSV_KINDS = new Set<TableColumnKind>(['integer', 'decimal', 'boolean', 'date', 'instant'])

const csvField = (value: TableCellValue, neutralize: boolean): string => {
  if (value === null) return ''
  const raw = typeof value === 'string' ? value : String(value)
  const text = neutralize ? neutralizeCsvText(raw) : raw
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

const write = async (stream: WriteStream, text: string): Promise<void> => {
  if (!stream.write(text)) await once(stream, 'drain')
}

/** RFC 4180, with a byte-order mark so Excel reads it as UTF-8. */
export const csvWriter = (path: string): ExportWriter => {
  const stream = createWriteStream(path, { flags: 'wx', mode: 0o600 })
  const closed = once(stream, 'close')
  void closed.catch(() => undefined)
  let started = false
  const line = (fields: readonly string[]) => `${started ? '' : BOM}${fields.join(',')}\r\n`
  return {
    header: async (names) => {
      await write(stream, line(names.map((name) => csvField(name, true))))
      started = true
    },
    row: (cells) => write(stream, line(cells.map((cell) => csvField(cell.value, !NON_TEXT_CSV_KINDS.has(cell.kind))))),
    end: async () => {
      stream.end()
      await closed
    },
    abort: () => stream.destroy(),
  }
}

const DATE_FORMAT = 'yyyy-mm-dd'
const INSTANT_FORMAT = 'yyyy-mm-dd hh:mm:ss'

/** A cell as Excel holds it; Excel's dates are UTC here, as the table's are. */
const excelValue = (cell: ExportCell): ExcelJS.CellValue => {
  const { kind, value } = cell
  if (value === null) return null
  switch (kind) {
    case 'integer':
    case 'decimal':
      return typeof value === 'number' ? value : Number(value)
    case 'date':
      return new Date(`${String(value)}T00:00:00Z`)
    case 'instant':
      return new Date(String(value))
    default:
      return value
  }
}

/** A sheet name Excel accepts: at most 31 characters and none of `\ / ? * [ ] :`. */
const sheetName = (name: string): string => name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Table'

export const xlsxWriter = (path: string, name: string): ExportWriter => {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: path, useStyles: true, useSharedStrings: false })
  const sheet = workbook.addWorksheet(sheetName(name))
  return {
    header: async (names) => {
      sheet.addRow([...names]).commit()
    },
    row: async (cells) => {
      const row = sheet.addRow(cells.map(excelValue))
      cells.forEach((cell, index) => {
        if (cell.value === null) return
        if (cell.kind === 'date') row.getCell(index + 1).numFmt = DATE_FORMAT
        if (cell.kind === 'instant') row.getCell(index + 1).numFmt = INSTANT_FORMAT
      })
      row.commit()
    },
    end: async () => {
      sheet.commit()
      await workbook.commit()
    },
    abort: () => undefined,
  }
}
