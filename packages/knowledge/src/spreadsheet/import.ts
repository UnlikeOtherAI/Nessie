
import type { LedgerAttribution } from '@nessie/runtime'
import { SPREADSHEET_LIMITS } from '@nessie/schemas'
import { importCsv } from '@nessie/spreadsheet'
import {
  declaredUncompressedBytes,
  detectWorkbookFormat,
  scanXlsxWarnings,
  type XlsxImportWarning,
} from '@nessie/spreadsheet/xlsx-warnings'

import {
  createEmptyWorkbook,
  importXlsxBytes,
  type SpreadsheetWorkbook,
} from './engine.js'
import { invalidRequest, tooLarge, unsupportedFeature } from './errors.js'
import type { SpreadsheetWriteActor } from './deps.js'
import type { KnowledgePageRecord } from '../types.js'
import type { KnowledgeTransformationSource } from '../transformation-source.js'
import type { KnowledgePageVersionDisclosureInput } from '../types.js'

/**
 * Import, and converting an uploaded file node into a spreadsheet.
 *
 * **The parse runs on the worker, never on an API request.** `fromXlsx` plus
 * `evaluate()` on a foreign workbook writes one diagnostic line per affected
 * cell to fd 1 from a Rust thread — tens of thousands of them for a small file
 * — and when that write fails the engine panics inside the napi call and the
 * process dies, uncatchably. `engine.ts` makes that a capability the API never
 * grants, so this module's parsing half only runs where it is safe.
 *
 * The caps are the spike's, not the plan's: a 3.27 MB xlsx already needs
 * ~864 MB resident and sheet XML decompresses about 11:1, so the plan's 64 MiB
 * parse cap would admit a workbook needing roughly 15 GB. The binding has no
 * cap of its own, so this is the only place one exists.
 *
 * They live in `SPREADSHEET_LIMITS` (`packages/schemas/src/spreadsheet.ts`)
 * so the admin, the tools and this path refuse the same upload.
 */
export const SPREADSHEET_IMPORT_LIMITS = {
  maxImportBytes: SPREADSHEET_LIMITS.maxImportBytes,
  maxImportUncompressedBytes: SPREADSHEET_LIMITS.maxImportUncompressedBytes,
  maxCsvBytes: SPREADSHEET_LIMITS.maxCsvImportBytes,
} as const

export type { XlsxImportWarning }

/**
 * Everything that can be decided about an upload **without handing it to the
 * engine**: the format, the caps and the loss list. Safe on any process, and
 * what the API route runs before it enqueues the parse.
 */
export const inspectUpload = (
  filename: string,
  bytes: Buffer,
): { format: 'xlsx' | 'csv'; warnings: XlsxImportWarning[] } => {
  const format = detectWorkbookFormat(bytes.subarray(0, 1_024))

  if (format === 'xls') {
    // Refused by name, not by the engine's message: its error for a 1997 file
    // is byte-identical to its error for a corrupt zip, so without sniffing a
    // person who uploaded an old file is told their file is broken.
    throw unsupportedFeature(
      'This is the older .xls format. Open it and save it as .xlsx, then upload that.',
      { filename },
    )
  }

  if (format === 'xlsx') {
    if (bytes.byteLength > SPREADSHEET_IMPORT_LIMITS.maxImportBytes) {
      throw tooLarge('That workbook is too large to import', {
        bytes: bytes.byteLength,
        maxBytes: SPREADSHEET_IMPORT_LIMITS.maxImportBytes,
      })
    }
    const uncompressed = declaredUncompressedBytes(bytes)
    if (uncompressed === null) {
      throw unsupportedFeature('That file could not be read as a workbook', { filename })
    }
    if (uncompressed > SPREADSHEET_IMPORT_LIMITS.maxImportUncompressedBytes) {
      throw tooLarge('That workbook expands to more than this instance will open', {
        uncompressedBytes: uncompressed,
        maxUncompressedBytes: SPREADSHEET_IMPORT_LIMITS.maxImportUncompressedBytes,
      })
    }
    return { format: 'xlsx', warnings: scanXlsxWarnings(bytes) }
  }

  if (format === 'csv-or-text') {
    if (bytes.byteLength > SPREADSHEET_IMPORT_LIMITS.maxCsvBytes) {
      throw tooLarge('That file is too large to import', {
        bytes: bytes.byteLength,
        maxBytes: SPREADSHEET_IMPORT_LIMITS.maxCsvBytes,
      })
    }
    return { format: 'csv', warnings: [] }
  }

  throw unsupportedFeature('That file is not a spreadsheet', { filename })
}

/**
 * The workbook an upload becomes. **Worker only** for an xlsx — `engine.ts`
 * refuses to parse one in a process that has not been granted the capability.
 */
export const workbookFromUpload = (
  filename: string,
  bytes: Buffer,
): { workbook: SpreadsheetWorkbook; warnings: XlsxImportWarning[] } => {
  const { format, warnings } = inspectUpload(filename, bytes)
  if (format === 'xlsx') return { workbook: importXlsxBytes(bytes), warnings }

  const workbook = createEmptyWorkbook('Sheet1')
  // `pasteCsvString` is tab-separated despite its name, so a real CSV is
  // parsed by `@nessie/spreadsheet`'s own reader and handed over as a block.
  const result = importCsv(workbook.model, { csv: bytes.toString('utf8'), sheet: 0 })
  if (result.rowCount === 0) throw invalidRequest('That file has no rows', { filename })
  workbook.model.evaluate()
  return { workbook, warnings }
}

export type ImportSpreadsheetInput = {
  organizationId: string
  spaceId: string
  projectId: string
  title: string
  filename: string
  bytes: Buffer
  parentPageId?: string | null
  taskId?: string | null
  actor: SpreadsheetWriteActor
  attribution: LedgerAttribution
  createdBy: string
  creationKey?: string
  source?: KnowledgeTransformationSource
  disclosure?: KnowledgePageVersionDisclosureInput
  revalidate?: () => Promise<void>
}

export type ImportSpreadsheetResult = {
  page: KnowledgePageRecord
  versionId: string
  warnings: XlsxImportWarning[]
}

export { stageSpreadsheetImport, stageFileConversion } from './import-stage.js'

export { completeSpreadsheetImport } from './import-complete.js'
