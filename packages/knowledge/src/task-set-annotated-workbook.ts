import { createWriteStream } from 'node:fs'
import { finished } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import ExcelJS from 'exceljs'
import type { TaskSetDisclosure, TaskSetSource, TaskSetOutput } from '@nessie/schemas'
import { assertWorkbookBudget, withTaskSetSourceFile } from './task-set-source-file.js'
import { readExcelWorksheetInfo, readTaskSetExcelRows } from './task-set-xlsx.js'
import { taskSetExcelValue } from './task-set-workbooks.js'
import { TASK_SET_SOURCE_LIMITS, TaskSetSourceError } from './task-set-records.js'
import { taskSetArtifactEvidence } from './task-set-output-evidence.js'
import { taskSetExcelText, taskSetMappedResultValues, type TaskSetArtifactRow } from './task-set-output-render.js'

export type TaskSetOriginalWorkbook = {
  source: TaskSetSource
  stream: Readable
  disclosure: TaskSetDisclosure
}

const rowNumber = (row: TaskSetArtifactRow, sheet: string): number => {
  const prefix = `${sheet}!`
  const ordinal = row.sourceLocator?.startsWith(prefix)
    ? row.sourceLocator.slice(prefix.length).match(/^([1-9][0-9]*)(?:;key=|$)/)?.[1] : undefined
  if (!ordinal || Number(ordinal) > 1_048_576) {
    throw new TaskSetSourceError('invalid_output', 'A result has no matching original worksheet row.')
  }
  return Number(ordinal)
}

/** Copy all original worksheet values and annotate committed results without exposing omitted fields to inference. */
export const renderAnnotatedTaskSetWorkbook = async (
  path: string, output: Extract<TaskSetOutput, { kind: 'spreadsheet' }>,
  rows: AsyncIterable<TaskSetArtifactRow>, original: TaskSetOriginalWorkbook,
  revalidate: () => Promise<unknown>, base: TaskSetDisclosure,
) => {
  const { source } = original
  const sheetName = source.selection.sheet
  const header = source.selection.headerRow
  if (source.format !== 'xlsx' || !sheetName || !header) {
    original.stream.destroy()
    throw new TaskSetSourceError('invalid_output', 'Copying source columns needs an XLSX source with a worksheet and header row.')
  }
  const evidence = taskSetArtifactEvidence(output, base)
  evidence.add(original.disclosure)
  evidence.source({ pageId: source.pageId, versionId: source.versionId, sheet: sheetName })
  const destination = createWriteStream(path, { flags: 'wx', mode: 0o600 })
  const done = finished(destination)
  void done.catch(() => undefined)
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: destination, useSharedStrings: false, useStyles: false })
  const sheet = workbook.addWorksheet(sheetName)
  const results = rows[Symbol.asyncIterator]()
  let current: IteratorResult<TaskSetArtifactRow> = { done: true, value: undefined }
  let count = 0
  try {
    current = await results.next()
    for await (const ignored of withTaskSetSourceFile(original.stream, async function* (sourcePath) {
      await assertWorkbookBudget(sourcePath)
      const info = (await readExcelWorksheetInfo(sourcePath, sheetName)).find(entry => entry.name === sheetName)
      if (!info) throw new TaskSetSourceError('invalid_output', 'The original worksheet is unavailable.')
      let width = info.columns ?? 0
      if (!width) {
        let scanned = 0
        for await (const row of readTaskSetExcelRows(sourcePath, sheetName)) {
          if (scanned++ % 200 === 0) await revalidate()
          width = Math.max(width, row.cellCount)
          if (width > TASK_SET_SOURCE_LIMITS.columns) break
        }
      }
      if (width > TASK_SET_SOURCE_LIMITS.columns || width + 1 + Object.keys(output.fields).length > 16_384) {
        throw new TaskSetSourceError('output_too_large', 'The annotated worksheet exceeds its column limit.')
      }
      let lastRow = 0
      let headerSeen = false
      const write = async (number: number, values: unknown[]) => {
        if (number % 200 === 1) await revalidate()
        if (values.length > width) throw new TaskSetSourceError('invalid_output', 'The original worksheet column count changed.')
        const sourceValues = Array.from({ length: width }, (_, index) => values[index] ?? '')
        evidence.source({ number, values: sourceValues })
        let appended: unknown[] = []
        if (number === header) {
          headerSeen = true
          const names = new Set(sourceValues.map(value => String(value)))
          appended = ['Research status', ...Object.keys(output.fields)].map(label => {
            let name = label
            for (let suffix = 2; names.has(name); suffix++) name = `${label} (${suffix})`
            names.add(name)
            return name
          })
        } else if (number > header) {
          if (!current.done && rowNumber(current.value, sheetName) < number) {
            throw new TaskSetSourceError('invalid_output', 'The result order does not match the original worksheet.')
          }
          if (!current.done && rowNumber(current.value, sheetName) === number) {
            const row = current.value
            evidence.row(row)
            appended = [row.status === 'skipped' ? 'Skipped' : 'Completed', ...taskSetMappedResultValues(row, output.fields)]
            count++
            current = await results.next()
          } else appended = ['Not started', ...Object.keys(output.fields).map(() => '')]
        }
        sheet.addRow([...sourceValues, ...appended].map(taskSetExcelText)).commit()
      }
      for await (const row of readTaskSetExcelRows(sourcePath, sheetName)) {
        for (let gap = lastRow + 1; gap < row.number; gap++) await write(gap, [])
        const values = Array.from({ length: row.cellCount }, (_, index) => {
          const value = taskSetExcelValue(row.getCell(index + 1))
          if (value && typeof value === 'object' && 'formula' in value) return value.value
          if (value && typeof value === 'object' && 'hyperlink' in value) return value.text
          return value
        })
        await write(row.number, values)
        lastRow = row.number
      }
      if (!headerSeen || !current.done) {
        throw new TaskSetSourceError('invalid_output', 'The source header or a result row could not be matched.')
      }
      yield undefined
    })) { void ignored }
    await workbook.commit()
    await done
    return { ...evidence.result(), count, extension: 'xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  } catch (error) {
    destination.destroy()
    await done.catch(() => undefined)
    throw error
  } finally {
    await results.return?.()
    original.stream.destroy()
  }
}
