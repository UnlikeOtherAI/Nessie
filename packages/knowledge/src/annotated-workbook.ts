import { createWriteStream } from 'node:fs'
import { finished } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import ExcelJS from 'exceljs'
import type { TaskSetDisclosure, TaskSetSource } from '@nessie/schemas'
import { assertWorkbookBudget, withTaskSetSourceFile } from './task-set-source-file.js'
import { readExcelWorksheetInfo, readTaskSetExcelRows } from './task-set-xlsx.js'
import { taskSetExcelValue } from './task-set-workbooks.js'
import { TASK_SET_SOURCE_LIMITS, TaskSetSourceError } from './task-set-records.js'
import { taskSetArtifactEvidence } from './task-set-output-evidence.js'
import { taskSetExcelText } from './task-set-output-render.js'

export type OriginalWorkbook = {
  source: TaskSetSource
  stream: Readable
  disclosure: TaskSetDisclosure
}

export type WorkbookRowProgress = {
  sourceRow: number
  sourceKey?: string
  status: string
  fields: Record<string, unknown>
  disclosure: unknown
  evidence?: unknown
}

/** Copy all original worksheet values and annotate committed results without exposing omitted fields to inference. */
export const renderAnnotatedWorkbook = async (
  path: string, output: { columns: string[]; identity: unknown },
  rows: AsyncIterable<WorkbookRowProgress>, original: OriginalWorkbook,
  revalidate: () => Promise<unknown>, base: TaskSetDisclosure,
) => {
  const { source } = original
  const sheetName = source.selection.sheet
  const header = source.selection.headerRow
  if (source.format !== 'xlsx' || !sheetName || !header || sheetName.length > 31 || /[\\/*?:[\]]/.test(sheetName)) {
    original.stream.destroy()
    throw new TaskSetSourceError('invalid_output', 'Copying source columns needs an XLSX source with a worksheet and header row.')
  }
  const evidence = taskSetArtifactEvidence(output.identity, base)
  evidence.add(original.disclosure)
  evidence.source({ pageId: source.pageId, versionId: source.versionId, sheet: sheetName })
  const destination = createWriteStream(path, { flags: 'wx', mode: 0o600 })
  const done = finished(destination)
  void done.catch(() => undefined)
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    stream: destination, useSharedStrings: false, useStyles: false,
  })
  const sheet = workbook.addWorksheet(sheetName)
  const results = rows[Symbol.asyncIterator]()
  let current: IteratorResult<WorkbookRowProgress> = { done: true, value: undefined }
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
      if (width > TASK_SET_SOURCE_LIMITS.columns || width + 1 + output.columns.length > 16_384) {
        throw new TaskSetSourceError('output_too_large', 'The annotated worksheet exceeds its column limit.')
      }
      let lastRow = 0
      let headerSeen = false
      let sourceKeyColumn = -1
      const write = async (number: number, values: unknown[]) => {
        if (number % 200 === 1) await revalidate()
        if (values.length > width) throw new TaskSetSourceError('invalid_output', 'The original worksheet column count changed.')
        const sourceValues = Array.from({ length: width }, (_, index) => values[index] ?? '')
        let rowBytes = 0
        for (const value of sourceValues) {
          const literal = taskSetExcelText(value)
          rowBytes += Buffer.byteLength(JSON.stringify(literal))
          if (rowBytes > TASK_SET_SOURCE_LIMITS.recordBytes) {
            throw new TaskSetSourceError('input_too_large', 'An original worksheet row exceeds the supported text limit.')
          }
        }
        evidence.source({ number, values: sourceValues })
        let appended: unknown[] = []
        if (number === header) {
          headerSeen = true
          sourceKeyColumn = sourceValues.findIndex(value => value === 'sharpgrid_id')
          const names = new Set(sourceValues.map(value => String(value)))
          appended = ['Research status', ...output.columns].map(label => {
            let name = label
            for (let suffix = 2; names.has(name); suffix++) name = `${label} (${suffix})`
            names.add(name)
            return name
          })
        } else if (number > header) {
          if (!current.done && current.value.sourceRow < number) {
            throw new TaskSetSourceError('invalid_output', 'The result order does not match the original worksheet.')
          }
          if (!current.done && current.value.sourceRow === number) {
            const row = current.value
            if (row.sourceKey && (sourceKeyColumn < 0 || String(sourceValues[sourceKeyColumn]) !== row.sourceKey)) {
              throw new TaskSetSourceError('invalid_output', 'A progress identifier does not match the original source row.')
            }
            evidence.row(row)
            appended = [row.status, ...output.columns.map(name => row.fields[name] ?? '')]
            count++
            current = await results.next()
          } else appended = ['Not started', ...output.columns.map(() => '')]
        }
        sheet.addRow([...sourceValues, ...appended].map(taskSetExcelText)).commit()
      }
      for await (const row of readTaskSetExcelRows(sourcePath, sheetName)) {
        for (let gap = lastRow + 1; gap < row.number; gap++) await write(gap, [])
        const values = Array.from({ length: row.cellCount }, (_, index) => {
          const value = taskSetExcelValue(row.getCell(index + 1))
          if (value && typeof value === 'object' && 'formula' in value && 'value' in value) return value.value
          if (value && typeof value === 'object' && 'hyperlink' in value && 'text' in value) return value.text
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
