import type { Readable } from 'node:stream'
import type { TaskSetDisclosure } from '@nessie/schemas'
import { withTaskSetSourceFile, assertWorkbookBudget } from './task-set-source-file.js'
import { readExcelWorksheetInfo, readTaskSetExcelRows } from './task-set-xlsx.js'
import { TaskSetSourceError } from './task-set-records.js'
import type { WorkbookRowProgress } from './annotated-workbook.js'

export const WORKBOOK_PROGRESS_FIELDS = [
  'CRM record URL', 'Research dossier URL', 'Researched at', 'Completed day', 'Coordinator',
  'Claimed at', 'Lease expires at', 'Retry note',
] as const
const statuses = new Set(['Not started', 'Researching', 'Completed', 'Duplicate', 'Retry', 'Blocked', 'Skipped'])

/** A sparse native sheet is the editable ledger; this reads its immutable saved XLSX rendition. */
export const readWorkbookProgress = async (
  stream: Readable, disclosure: TaskSetDisclosure, range?: { first: number; last: number },
): Promise<Map<number, WorkbookRowProgress>> => {
  for await (const result of withTaskSetSourceFile(stream, async function* (path) {
    await assertWorkbookBudget(path)
    const sheet = (await readExcelWorksheetInfo(path))[0]?.name
    if (!sheet) throw new TaskSetSourceError('invalid_input', 'The progress spreadsheet has no worksheet.')
    let headers: string[] | null = null
    const found = new Map<number, WorkbookRowProgress>()
    const seen = new Set<number>()
    let bytes = 0
    for await (const row of readTaskSetExcelRows(path, sheet)) {
      if (row.cellCount > 512) throw new TaskSetSourceError('input_too_large', 'The progress spreadsheet has too many columns.')
      const values = Array.from({ length: row.cellCount }, (_, index) => {
        const text = row.getCell(index + 1).text
        if (text.length > 32_767) throw new TaskSetSourceError('input_too_large', 'A progress cell exceeds the Excel text limit.')
        return text
      })
      if (row.number === 1) {
        headers = values
        if (new Set(headers).size !== headers.length || !headers.includes('Source row') || !headers.includes('Research status')) {
          throw new TaskSetSourceError('invalid_mapping', 'The first worksheet needs Source row and Research status columns.')
        }
        continue
      }
      if (values.every(value => !value)) continue
      if (!headers) throw new TaskSetSourceError('invalid_mapping', 'The progress spreadsheet needs a header row.')
      const data = Object.fromEntries(headers.map((name, index) => [name, values[index] ?? '']))
      const sourceRow = Number(data['Source row'])
      if (!Number.isInteger(sourceRow) || sourceRow < 2 || sourceRow > 1_048_576 || !statuses.has(data['Research status']!)) {
        throw new TaskSetSourceError('invalid_input', 'Each progress row needs an original source row and a valid Research status.')
      }
      if (seen.has(sourceRow)) throw new TaskSetSourceError('invalid_input', 'The progress spreadsheet has duplicate Source row values.')
      seen.add(sourceRow)
      bytes += Buffer.byteLength(JSON.stringify(data))
      if (seen.size > 100_000 || bytes > 64 * 1024 * 1024) {
        throw new TaskSetSourceError('input_too_large', 'The progress spreadsheet exceeds its row or text limit.')
      }
      if (range && (sourceRow < range.first || sourceRow > range.last)) continue
      found.set(sourceRow, { sourceRow, sourceKey: data.sharpgrid_id || undefined,
        status: data['Research status']!, disclosure,
        fields: Object.fromEntries(WORKBOOK_PROGRESS_FIELDS.map(name => [name, data[name] ?? ''])) })
    }
    if (!headers) throw new TaskSetSourceError('invalid_mapping', 'The progress spreadsheet needs a header row.')
    yield found
  })) return result
  throw new TaskSetSourceError('invalid_input', 'The progress spreadsheet could not be read.')
}
