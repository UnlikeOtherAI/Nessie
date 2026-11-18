import type { Readable } from 'node:stream'
import type { FileService } from '@nessie/runtime'

import { TaskSetSourceError } from './task-set-records.js'
import { parseTaskSetSource } from './task-set-sources.js'
import { readWorkbookPreview } from './workbook-preview.js'

// A file as Tables imports it: its sheets, and its rows as cells, read by the
// same bounded CSV and Excel readers task sets use. `@nessie/team-data` takes
// this through its own small `TableImportSource` interface and never imports
// this package. docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"

export type TableImportFileFormat = 'csv' | 'tsv' | 'xlsx'
export type TableImportFileCell = string | number | boolean | null

/** A file the reader could not read; `code` is what the table importer answers with. */
export class TableImportFileError extends Error {
  constructor(readonly code: 'unreadable_file' | 'unsupported_file', message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'TableImportFileError'
  }
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** The format a file is read as, from its name and then its type; null for any other file. */
export const tableImportFormatOf = (filename: string, mime?: string | null): TableImportFileFormat | null => {
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase()
  if (extension === 'csv') return 'csv'
  if (extension === 'tsv' || extension === 'tab') return 'tsv'
  if (extension === 'xlsx') return 'xlsx'
  const type = mime?.split(';')[0]?.trim().toLowerCase()
  if (type === 'text/csv') return 'csv'
  if (type === 'text/tab-separated-values') return 'tsv'
  if (type === XLSX_MIME) return 'xlsx'
  return null
}

/** The task-set parser keys records by page and version; an import reads them only for their cells. */
const UNKEYED = '00000000-0000-4000-8000-000000000000'

/** An Excel date cell with no time of day: the reader gives it as UTC midnight. */
const DATE_ONLY = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.000)?Z$/

const cellOf = (value: unknown, format: TableImportFileFormat): TableImportFileCell => {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return format === 'xlsx' ? DATE_ONLY.exec(value)?.[1] ?? value : value
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'object') {
    // A formula's saved result, a link's text.
    if ('formula' in value && 'value' in value) return cellOf(value.value, format)
    if ('hyperlink' in value && 'text' in value) return cellOf(value.text, format)
  }
  throw new TableImportFileError('unreadable_file', 'The file holds a cell value that cannot be read.')
}

const asFileError = (error: unknown): unknown => error instanceof TaskSetSourceError
  ? new TableImportFileError('unreadable_file', error.message, { cause: error }) : error

async function* rowsOf(
  format: TableImportFileFormat, open: () => Promise<Readable>, sheet: string | null,
): AsyncGenerator<TableImportFileCell[]> {
  try {
    const records = parseTaskSetSource(await open(), {
      kind: 'document', pageId: UNKEYED, versionId: UNKEYED, format, selection: sheet ? { sheet } : {},
    })
    for await (const record of records) yield (record.columns ?? []).map((value) => cellOf(value, format))
  } catch (error) {
    throw asFileError(error)
  }
}

/**
 * A file's sheets and rows. `open` opens the bytes from the start each time
 * (a FileService stream); every call to `rows` reads the file again.
 */
export const openTableImportFile = (input: { format: TableImportFileFormat; open: () => Promise<Readable> }) => ({
  sheets: async (): Promise<string[]> => {
    if (input.format !== 'xlsx') return []
    try {
      const preview = await readWorkbookPreview(await input.open(), { firstRow: 1, limit: 1 })
      return preview.sheets.map((sheet) => sheet.name)
    } catch (error) {
      throw asFileError(error)
    }
  },
  rows: (sheet: string | null): AsyncIterable<TableImportFileCell[]> => rowsOf(input.format, input.open, sheet),
})

/** A stored file (an upload, or a page version's file) as an import reads it, through FileService. */
export const openTableImportAttachment = (
  fileService: Pick<FileService, 'openStream'>, organizationId: string,
  file: { format: TableImportFileFormat; attachmentId: string },
) => openTableImportFile({ format: file.format, open: async () => {
  const opened = await fileService.openStream(file.attachmentId, organizationId)
  if (!opened) throw new TableImportFileError('unreadable_file', 'The file\'s bytes are not available.')
  return opened.stream
} })
