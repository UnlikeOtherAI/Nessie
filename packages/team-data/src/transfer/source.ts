import type { TableImportFormat, TableImportSourceSummary } from '@nessie/schemas'

import { tableRefusal } from '../catalog/refusal.js'
import { TeamDataRefusalError } from '../errors.js'

// What an import reads: a small interface the caller supplies. Parsing a
// file is the caller's, through the readers that already parse uploads and
// Documents files (`@nessie/knowledge`); this package only sees rows of cells.
// It never imports those readers: their package is too large to compile into
// this one. docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"

/** One cell as a reader gives it. A workbook's date arrives as `YYYY-MM-DD` or an ISO instant. */
export type TableImportCell = string | number | boolean | null

/** What an import records about its source, so any worker can open the same bytes again. */
export type TableImportSourceReference = {
  kind: 'attachment' | 'page'
  /** The upload, or the page the person named. */
  id: string
  name: string
  format: TableImportFormat
  /** The immutable bytes read: the upload itself, or the file of the page's latest version. */
  attachmentId: string
  /** The page version read, for a page. */
  versionId: string | null
}

/**
 * A file to import. `rows` opens it from the start each time it is called and
 * yields every row, the heading row included. A reader that finds the bytes
 * are not a file it can read rejects with an error whose `code` is
 * `unreadable_file` or `unsupported_file`; any other error is a failure to
 * reach the bytes and is not the file's fault.
 */
export type TableImportSource = {
  reference: TableImportSourceReference
  /** A workbook's sheets in order; empty for a delimited file. */
  sheets: () => Promise<string[]>
  rows: (sheet: string | null) => AsyncIterable<readonly TableImportCell[]>
}

const FILE_CODES = new Set(['unreadable_file', 'unsupported_file'])

const MESSAGES = {
  unreadable_file: 'The file could not be read. Check it opens, save it again as CSV or Excel, and try again.',
  unsupported_file: 'Tables import CSV, TSV and Excel (.xlsx) files.',
} as const

/** The refusal a reader's file error stands for, or null for any other error. */
export const fileRefusalOf = (error: unknown): TeamDataRefusalError | null => {
  if (typeof error !== 'object' || error === null) return null
  const code = (error as { code?: unknown }).code
  if (typeof code !== 'string' || !FILE_CODES.has(code)) return null
  const known = code as keyof typeof MESSAGES
  return new TeamDataRefusalError(tableRefusal(known, '', MESSAGES[known]), { cause: error })
}

/** `fn`, with a reader's file error answered as its refusal. */
export const readingSource = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn()
  } catch (error) {
    throw fileRefusalOf(error) ?? error
  }
}

export const sourceSummary = (reference: TableImportSourceReference): TableImportSourceSummary => ({
  kind: reference.kind, id: reference.id, name: reference.name.slice(0, 500), format: reference.format,
})
