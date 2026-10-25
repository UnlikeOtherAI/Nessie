import type { TaskSetDisclosure, TaskSetOutput } from '@nessie/schemas'
import { TaskSetSourceError } from './task-set-records.js'
import { taskSetMappedResultValues, type TaskSetArtifactRow } from './task-set-output-render.js'
import { renderAnnotatedWorkbook, type OriginalWorkbook, type WorkbookRowProgress } from './annotated-workbook.js'

export type TaskSetOriginalWorkbook = OriginalWorkbook

/** Task-set results adapt to the same original-file progress renderer as a linked sales ledger. */
export const renderAnnotatedTaskSetWorkbook = async (
  path: string, output: Extract<TaskSetOutput, { kind: 'spreadsheet' }>,
  rows: AsyncIterable<TaskSetArtifactRow>, original: TaskSetOriginalWorkbook,
  revalidate: () => Promise<unknown>, base: TaskSetDisclosure,
) => {
  const sheet = original.source.selection.sheet
  async function* progress(): AsyncGenerator<WorkbookRowProgress> {
    for await (const row of rows) {
      const prefix = `${sheet}!`
      const ordinal = row.sourceLocator?.startsWith(prefix)
        ? row.sourceLocator.slice(prefix.length).match(/^([1-9][0-9]*)(?:;key=|$)/)?.[1] : undefined
      if (!ordinal || Number(ordinal) > 1_048_576) {
        throw new TaskSetSourceError('invalid_output', 'A result has no matching original worksheet row.')
      }
      const values = taskSetMappedResultValues(row, output.fields)
      yield { sourceRow: Number(ordinal), status: row.status === 'skipped' ? 'Skipped' : 'Completed',
        fields: Object.fromEntries(Object.keys(output.fields).map((name, index) => [name, values[index]])),
        disclosure: row.disclosure, evidence: row }
    }
  }
  return renderAnnotatedWorkbook(path, { columns: Object.keys(output.fields), identity: output },
    progress(), original, revalidate, base)
}
