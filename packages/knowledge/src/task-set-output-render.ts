import { createWriteStream } from 'node:fs'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import ExcelJS from 'exceljs'
import type { TaskSetDisclosure, TaskSetOutput } from '@nessie/schemas'
import { TaskSetSourceError, taskSetCanonicalJson, taskSetField } from './task-set-records.js'
import { taskSetArtifactEvidence } from './task-set-output-evidence.js'

export type TaskSetArtifactRow = {
  id: string
  sequence: number
  input: unknown
  result: string | null
  disclosure: unknown
  sourceLocator?: string | null
  status?: string
}
export type TaskSetArtifactFormat = Exclude<TaskSetOutput, { kind: 'journal' }>

export const taskSetExcelText = (value: unknown): string | number | boolean => {
  const cell = typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string'
    ? value : taskSetCanonicalJson(value)
  if (typeof cell === 'string' && cell.length > 32_767) {
    throw new TaskSetSourceError('output_too_large', 'A result exceeds Excel cell capacity; choose JSONL output.')
  }
  // Plain strings stay strings, including those beginning with '='. Never manufacture formula objects.
  return cell
}

export const taskSetMappedResultValues = (row: TaskSetArtifactRow, mapping: Record<string, string>): unknown[] => {
  const fields = Object.values(mapping)
  let result: unknown = row.result
  if (fields.length && row.result !== null) {
    try { result = JSON.parse(row.result) as unknown } catch {
      throw new TaskSetSourceError('invalid_output', 'Mapped spreadsheet output requires a JSON result.')
    }
  }
  return fields.map((field) => row.result === null ? '' : taskSetField(result, field))
}

const spreadsheetValues = (row: TaskSetArtifactRow, output: TaskSetArtifactFormat): unknown[] =>
  output.kind === 'spreadsheet' ? [row.sequence, row.id, taskSetCanonicalJson(row.input), row.result ?? '',
    ...taskSetMappedResultValues(row, output.fields)] : []

/** Validate before committing an item, using the exact rules the final artifact writer applies. */
export const validateTaskSetArtifactRow = (output: TaskSetOutput, row: TaskSetArtifactRow): void => {
  if (output.kind === 'spreadsheet') spreadsheetValues(row, output).forEach(taskSetExcelText)
}

/** A streaming writer consumes persisted rows; it never calls a model or mutates the input workbook. */
export const renderTaskSetArtifact = async (
  path: string, output: TaskSetArtifactFormat, rows: AsyncIterable<TaskSetArtifactRow>,
  revalidate: () => Promise<unknown>,
  baseDisclosure: TaskSetDisclosure = { classified: true, basisScopes: [], disclosureSources: [] },
): Promise<{ contentHash: string; disclosure: TaskSetDisclosure; count: number; mime: string; extension: string }> => {
  const evidence = taskSetArtifactEvidence(output, baseDisclosure)
  let count = 0
  const destination = createWriteStream(path, { flags: 'wx', mode: 0o600 })
  const destinationDone = finished(destination)
  void destinationDone.catch(() => undefined)
  const spreadsheet = output.kind === 'spreadsheet'
    ? new ExcelJS.stream.xlsx.WorkbookWriter({ stream: destination, useSharedStrings: false, useStyles: false }) : null
  const sheet = spreadsheet?.addWorksheet('Results')
  if (sheet && output.kind === 'spreadsheet') {
    sheet.addRow(['Sequence', 'Item ID', 'Source input (JSON)', 'Result', ...Object.keys(output.fields)]).commit()
  }
  const text = spreadsheet ? null : destination
  try {
    for await (const row of rows) {
      if (count % 200 === 0) await revalidate()
      validateTaskSetArtifactRow(output, row)
      evidence.row(row)
      if (sheet) {
        if (count >= 1_048_575) throw new TaskSetSourceError('output_too_large', 'The result exceeds the Excel row limit.')
        sheet.addRow(spreadsheetValues(row, output).map(taskSetExcelText)).commit()
      } else if (text) {
        const chunk = output.kind === 'documents' && output.format === 'jsonl'
          ? `${taskSetCanonicalJson({ id: row.id, sequence: row.sequence, input: row.input, result: row.result })}\n`
          : `Item ${row.sequence} (${row.id})\n${row.result ?? ''}\n\n`
        if (!text.write(chunk)) await once(text, 'drain')
      }
      count++
    }
    if (spreadsheet) await spreadsheet.commit()
    if (text) text.end()
    await destinationDone
    return {
      ...evidence.result(), count,
      mime: spreadsheet ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : output.kind === 'documents' && output.format === 'jsonl' ? 'application/x-ndjson' : 'text/plain; charset=utf-8',
      extension: spreadsheet ? 'xlsx' : output.kind === 'documents' && output.format === 'jsonl' ? 'jsonl' : 'txt',
    }
  } catch (error) {
    destination.destroy()
    await destinationDone.catch(() => undefined)
    throw error
  }
}
