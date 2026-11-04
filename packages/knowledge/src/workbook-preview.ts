import type { Readable } from 'node:stream'
import type { WorkbookPreview } from '@nessie/schemas'
import { TaskSetSourceError, TASK_SET_SOURCE_LIMITS } from './task-set-records.js'
import { assertWorkbookBudget, withTaskSetSourceFile } from './task-set-source-file.js'
import { readExcelWorksheetInfo, readTaskSetExcelRows } from './task-set-xlsx.js'

/** Inspect immutable uploaded bytes without constructing or evaluating a whole workbook. */
export const readWorkbookPreview = async (
  input: Readable,
  options: { sheet?: string; firstRow: number; limit: number },
): Promise<WorkbookPreview> => {
  for await (const preview of withTaskSetSourceFile(input, async function* (path) {
    await assertWorkbookBudget(path)
    const sheets = await readExcelWorksheetInfo(path, options.sheet)
    const selected = options.sheet ?? sheets[0]?.name
    if (!selected || !sheets.some(sheet => sheet.name === selected)) {
      throw new TaskSetSourceError('invalid_mapping', 'Choose a worksheet from this file.')
    }
    if ((sheets.find(sheet => sheet.name === selected)?.columns ?? 0) > TASK_SET_SOURCE_LIMITS.columns) {
      throw new TaskSetSourceError('input_too_large', 'The worksheet has too many columns to preview.')
    }
    const rows: WorkbookPreview['rows'] = []
    let bytes = 0
    let hasMore = false
    let keyColumn: number | undefined
    for await (const row of readTaskSetExcelRows(path, selected)) {
      if (row.cellCount > TASK_SET_SOURCE_LIMITS.columns) {
        throw new TaskSetSourceError('input_too_large', 'The worksheet has too many columns to preview.')
      }
      if (row.number === 1) {
        const index = Array.from({ length: row.cellCount }, (_, index) => row.getCell(index + 1).text)
          .findIndex(value => value === 'sharpgrid_id')
        if (index >= 0) keyColumn = index
      }
      if (row.number < options.firstRow) continue
      if (row.number >= options.firstRow + options.limit) { hasMore = true; break }
      if (row.cellCount > TASK_SET_SOURCE_LIMITS.columns) {
        throw new TaskSetSourceError('input_too_large', 'The worksheet has too many columns to preview.')
      }
      const cells = Array.from({ length: row.cellCount }, (_, index) => {
        const cell = row.getCell(index + 1)
        const value = cell.value
        const text = value === null || value === undefined ? ''
          : value instanceof Date ? value.toISOString()
            : typeof value !== 'object' ? String(value)
              : 'richText' in value ? value.richText.map(part => part.text).join('')
                : 'formula' in value || 'sharedFormula' in value
                  ? value.result === undefined ? `=${cell.formula}` : String(value.result)
                  : 'hyperlink' in value ? value.text : 'error' in value ? value.error : cell.text
        if (text.length > 32_767) throw new TaskSetSourceError('input_too_large', 'A preview cell exceeds the Excel text limit.')
        bytes += Buffer.byteLength(JSON.stringify(text))
        if (bytes > 4 * 1024 * 1024) {
          throw new TaskSetSourceError('input_too_large', 'This preview is too large. Choose fewer rows.')
        }
        return text
      })
      rows.push({ number: row.number, cells })
    }
    yield { sheets, sheet: selected, rows, hasMore, ...(keyColumn === undefined ? {} : { keyColumn }) }
  })) return preview
  throw new TaskSetSourceError('invalid_input', 'The workbook could not be read.')
}
