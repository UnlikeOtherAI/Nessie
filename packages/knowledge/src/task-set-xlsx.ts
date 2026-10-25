import { Readable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import ExcelJS from 'exceljs'
import Unzipper from 'unzipper'
import { TASK_SET_SOURCE_LIMITS, TaskSetSourceError } from './task-set-records.js'

/**
 * ExcelJS 4.4's whole-ZIP reader drops late metadata in multi-sheet archives
 * and leaks its deferred worksheet scratch files when interrupted. Use its
 * pinned XML/cell parser with explicit ZIP-entry ownership instead. This is
 * the only private-library seam; multi-sheet, formula and scale tests guard it.
 */
type EntryParser = {
  model?: { sheets?: Array<{ name: string; rId: string }> }
  workbookRels?: Array<{ Id: string; Target: string }>
  _parseWorkbook: (entry: Readable) => Promise<void>
  _parseRels: (entry: Readable) => Promise<void>
  _parseStyles: (entry: Readable) => Promise<void>
  _parseSharedStrings: (entry: Readable) => AsyncIterable<unknown>
  _parseWorksheet: (entry: Readable, sheetNumber: string) => Iterable<{ value: AsyncIterable<ExcelJS.Row> }>
}

const openExcelReader = async (path: string) => {
  const directory = await Unzipper.Open.file(path)
  const entries = new Map(directory.files.map((entry) => [entry.path, entry]))
  if (entries.size !== directory.files.length) {
    throw new TaskSetSourceError('invalid_input', 'The workbook contains duplicate ZIP entries.')
  }
  let expanded = 0
  let metadataBytes = 0
  const read = async <T>(name: string, consume: (input: Readable) => Promise<T>): Promise<T> => {
    const entry = entries.get(name)
    if (!entry) throw new TaskSetSourceError('invalid_input', `The workbook is missing ${name}.`)
    const raw = entry.stream()
    const decoder = new StringDecoder('utf8')
    const input = Readable.from((async function* () {
      for await (const chunk of raw) {
        const bytes = Buffer.from(chunk as Uint8Array)
        expanded += bytes.length
        metadataBytes += bytes.length
        if (metadataBytes > TASK_SET_SOURCE_LIMITS.workbookMetadataBytes) {
          throw new TaskSetSourceError('input_too_large', 'The workbook metadata exceeds the supported limit.')
        }
        if (expanded > TASK_SET_SOURCE_LIMITS.expandedBytes) {
          throw new TaskSetSourceError('input_too_large', 'The expanded workbook exceeds the source byte limit.')
        }
        yield decoder.write(bytes)
      }
      const tail = decoder.end()
      if (tail) yield tail
    })())
    try { return await consume(input) } finally { input.destroy(); raw.destroy() }
  }
  const parser = new ExcelJS.stream.xlsx.WorkbookReader(path, {
    worksheets: 'emit', sharedStrings: 'cache', styles: 'cache', hyperlinks: 'ignore',
  }) as unknown as EntryParser
  await read('xl/workbook.xml', (input) => parser._parseWorkbook(input))
  await read('xl/_rels/workbook.xml.rels', (input) => parser._parseRels(input))
  if (entries.has('xl/styles.xml')) await read('xl/styles.xml', (input) => parser._parseStyles(input))
  if (entries.has('xl/sharedStrings.xml')) await read('xl/sharedStrings.xml', async (input) => {
    for await (const ignored of parser._parseSharedStrings(input)) { void ignored }
  })
  return { entries, parser, expanded }
}

export const readExcelWorksheetInfo = async (path: string, selectedSheet?: string) => {
  const { parser, entries } = await openExcelReader(path)
  const sheets = []
  const dimensionSheet = selectedSheet ?? parser.model?.sheets?.[0]?.name
  for (const sheet of parser.model?.sheets ?? []) {
    const target = parser.workbookRels?.find(relation => relation.Id === sheet.rId)?.Target
    const entry = target ? entries.get(`xl/${target}`) : undefined
    let prefix = ''
    if (entry && sheet.name === dimensionSheet) {
      const stream = entry.stream()
      try {
        for await (const chunk of stream) {
          prefix += Buffer.from(chunk as Uint8Array).toString('utf8')
          if (prefix.includes('<sheetData') || prefix.length >= 65_536) break
        }
      } finally { stream.destroy() }
    }
    const dimension = prefix.match(/<dimension\b[^>]*\bref=["']([^"']+)["']/)?.[1]
    const end = dimension?.split(':').at(-1)?.match(/^([A-Z]+)([0-9]+)$/)
    const columns = end?.[1] ? [...end[1]].reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0) : null
    const rows = end?.[2] ? Number(end[2]) : null
    sheets.push({ name: sheet.name,
      rows: rows && rows <= 1_048_576 ? rows : null,
      columns: columns && columns <= 16_384 ? columns : null })
  }
  return sheets
}

export async function* readTaskSetExcelRows(path: string, selectedSheet: string): AsyncGenerator<ExcelJS.Row> {
  const { entries, parser, expanded: metadataSize } = await openExcelReader(path)
  let expanded = metadataSize
  let rowStart = expanded
  const matches = parser.model?.sheets?.filter((sheet) => sheet.name === selectedSheet) ?? []
  if (matches.length !== 1) {
    throw new TaskSetSourceError('invalid_mapping', 'The selected worksheet does not exist or is ambiguous.')
  }
  const target = parser.workbookRels?.find((relation) => relation.Id === matches[0]?.rId)?.Target
  const number = target?.match(/^worksheets\/sheet(\d+)\.xml$/)?.[1]
  if (!target || !number) {
    throw new TaskSetSourceError('invalid_input', 'The selected worksheet has an unsupported file relationship.')
  }
  // The row iterator lives outside a callback so backpressure reaches the ZIP
  // inflater. All streams close when the caller returns after any chosen row.
  const entry = entries.get(`xl/${target}`)
  if (!entry) throw new TaskSetSourceError('invalid_input', 'The selected worksheet XML is missing.')
  const raw = entry.stream()
  // ExcelJS decodes each Buffer independently. Carry incomplete UTF-8 between
  // inflater chunks ourselves so a multibyte character never becomes U+FFFD.
  const decoder = new StringDecoder('utf8')
  const input = Readable.from((async function* () {
    for await (const chunk of raw) {
      const bytes = Buffer.from(chunk as Uint8Array)
      expanded += bytes.length
      if (expanded > TASK_SET_SOURCE_LIMITS.expandedBytes) {
        throw new TaskSetSourceError('input_too_large', 'The expanded workbook exceeds the source byte limit.')
      }
      if (expanded - rowStart > TASK_SET_SOURCE_LIMITS.recordBytes) {
        throw new TaskSetSourceError('input_too_large', 'A worksheet row exceeds the source text limit.')
      }
      yield decoder.write(bytes)
    }
    const tail = decoder.end()
    if (tail) yield tail
  })(), { highWaterMark: 1 })
  try {
    const sheet = parser._parseWorksheet(input, number)[Symbol.iterator]().next().value
    if (!sheet) throw new TaskSetSourceError('invalid_input', 'The selected worksheet could not be read.')
    for await (const row of sheet.value) {
      rowStart = expanded
      yield row
    }
  } finally { input.destroy(); raw.destroy() }
}
