import { dirname } from 'node:path'
import { type File } from 'unzipper'
import { attribute, openSpreadsheet, parseSpreadsheetXml, isSpreadsheetNamespace, spreadsheetXmlRoot } from './spreadsheet-xml.js'
import { SpreadsheetStrings } from './spreadsheet-strings.js'
import { decodeSpreadsheetText as decode, spreadsheetNumberFormats } from './spreadsheet-cell-values.js'

const csv = (value: string): string => /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
const column = (reference: string): number => {
  const match = /^([A-Z]{1,3})[1-9]\d*$/.exec(reference)
  if (!match) throw new Error('Invalid spreadsheet cell reference.')
  let value = 0
  for (const letter of match[1]!) value = value * 26 + letter.charCodeAt(0) - 64
  if (value > 16_384) throw new Error('Spreadsheet column exceeds the processing limit.')
  return value - 1
}
type Cell = { column: number; type: string; value: string; style: number | null }
type Row = { number: number; cells: Cell[] }

/** Only a row and one XML chunk are retained; formulas/links are never evaluated or followed. */
const readSheet = async (
  file: File, strings: SpreadsheetStrings, format: (value: string, style: number | null) => string,
  emit: (text: string) => Promise<void>,
): Promise<void> => {
  let width = 0
  let row: Row | null = null
  let cell: Cell | null = null
  let capture = false
  let phonetic = false
  let rowCharacters = 0
  let pending: Row[] = []
  let previous = 0
  const root = spreadsheetXmlRoot('worksheet')
  await parseSpreadsheetXml(file, parser => {
    parser.on('opentag', tag => {
      root(tag)
      if (!isSpreadsheetNamespace(tag.uri)) return
      if (tag.local === 'dimension') {
        const last = attribute(tag, 'ref')?.split(':').at(-1)
        if (last) width = column(last) + 1
      }
      if (tag.local === 'row') {
        const number = Number(attribute(tag, 'r') ?? previous + pending.length + 1)
        if (!Number.isSafeInteger(number) || number < 1 || number > 1_048_576) throw new Error('Invalid spreadsheet row.')
        row = { number, cells: [] }
        rowCharacters = 0
      }
      if (tag.local === 'c' && row) {
        const reference = attribute(tag, 'r')
        if (reference && Number(reference.replace(/^[A-Z]+/, '')) !== row.number) {
          throw new Error('Spreadsheet cell does not belong to its row.')
        }
        cell = { column: reference ? column(reference) : (row.cells.at(-1)?.column ?? -1) + 1,
          type: attribute(tag, 't') ?? 'n', value: '',
          style: attribute(tag, 's') === undefined ? null : Number(attribute(tag, 's')) }
        if (cell.column >= 16_384 || cell.column <= (row.cells.at(-1)?.column ?? -1)) {
          throw new Error('Spreadsheet cells are out of order.')
        }
      }
      if (tag.local === 'rPh') phonetic = true
      if (cell && (tag.local === 'v' || tag.local === 't' && !phonetic)) capture = true
    })
    const acceptText = (text: string): void => {
      if (!capture || !cell) return
      cell.value += text
      rowCharacters += text.length
      if (cell.value.length > 128 * 1024 || rowCharacters > 4 * 1024 * 1024) {
        throw new Error('Spreadsheet row exceeds the processing limit.')
      }
    }
    parser.on('text', acceptText)
    parser.on('cdata', acceptText)
    parser.on('closetag', tag => {
      if (!isSpreadsheetNamespace(tag.uri)) return
      if (tag.local === 'v' || tag.local === 't') capture = false
      if (tag.local === 'rPh') phonetic = false
      if (tag.local === 'c' && row && cell) { row.cells.push(cell); cell = null }
      if (tag.local === 'row' && row) { pending.push(row); row = null }
    })
  }, async () => {
    const batch = pending
    pending = []
    for (const next of batch) {
      if (next.number <= previous) throw new Error('Spreadsheet rows are out of order.')
      const columns = Math.max(width, (next.cells.at(-1)?.column ?? -1) + 1)
      for (let missing = previous + 1; missing < next.number; missing++) await emit(`${','.repeat(Math.max(0, columns - 1))}\n`)
      const values = Array<string>(columns).fill('')
      let resolvedCharacters = 0
      for (const item of next.cells) {
        const value = item.value === '' ? '' : item.type === 's' ? await strings.get(Number(item.value))
          : item.type === 'b' ? item.value === '1' ? 'TRUE' : 'FALSE'
            : item.type === 'n' ? format(item.value, item.style) : item.value
        resolvedCharacters += value.length
        if (resolvedCharacters > 4 * 1024 * 1024) throw new Error('Spreadsheet row exceeds the processing limit.')
        values[item.column] = csv(decode(value))
      }
      await emit(`${values.join(',')}\n`)
      previous = next.number
    }
  })
}

/** XLSX/XLSM use a seekable source and disk dictionary, never SheetJS's whole-workbook object. */
export const readSpreadsheetSections = async (path: string, emit: (text: string) => Promise<void>): Promise<void> => {
  const workbook = await openSpreadsheet(path)
  const format = await spreadsheetNumberFormats(workbook.styles, workbook.date1904)
  const strings = await SpreadsheetStrings.create(dirname(path), workbook.sharedStrings)
  try {
    for (const sheet of workbook.sheets) {
      await emit(`# ${decode(sheet.name)}\n`)
      await readSheet(sheet.file, strings, format, emit)
      await emit('\n')
    }
  } finally { await strings.close() }
}
