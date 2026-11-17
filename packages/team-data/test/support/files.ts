import type { Readable } from 'node:stream'

import ExcelJS from 'exceljs'

import type { TableImportCell } from '../../src/index.js'

// Reading an exported file back in a test: the bytes, a CSV's rows, and a
// workbook's cells the way the caller's reader hands them to an import
// (a date with no time as `YYYY-MM-DD`, any other as an ISO instant).

export const bytesOf = async (body: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks)
}

/** RFC 4180 rows, for checking what an export wrote. */
export const parseCsv = (text: string): string[][] => {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/, '')
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!
    if (quoted) {
      if (char !== '"') {
        field += char
      } else if (source[index + 1] === '"') {
        field += '"'
        index += 1
      } else {
        quoted = false
      }
    } else if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

const DATE_ONLY = /^(\d{4}-\d{2}-\d{2})T00:00:00\.000Z$/

const cellOf = (value: ExcelJS.CellValue): TableImportCell => {
  if (value === null || value === undefined) return null
  if (value instanceof Date) {
    const iso = value.toISOString()
    return DATE_ONLY.exec(iso)?.[1] ?? iso
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  throw new Error(`an export wrote a cell the test cannot read: ${JSON.stringify(value)}`)
}

/** The first sheet's rows, each as wide as the heading row. */
export const readWorkbook = async (
  bytes: Buffer,
): Promise<{ raw: ExcelJS.CellValue[][]; rows: TableImportCell[][] }> => {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(bytes as unknown as ArrayBuffer)
  const sheet = workbook.worksheets[0]
  if (!sheet) throw new Error('the export has no sheet')
  const width = sheet.getRow(1).cellCount
  const raw: ExcelJS.CellValue[][] = []
  sheet.eachRow({ includeEmpty: false }, (row) => {
    raw.push(Array.from({ length: width }, (_, index) => row.getCell(index + 1).value ?? null))
  })
  return { raw, rows: raw.map((cells) => cells.map(cellOf)) }
}
