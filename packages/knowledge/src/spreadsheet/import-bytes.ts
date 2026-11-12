import type { Readable } from 'node:stream'
import { SPREADSHEET_LIMITS } from '@nessie/schemas'
import { detectWorkbookFormat } from '@nessie/spreadsheet/xlsx-warnings'
import { tooLarge } from './errors.js'

/** Metadata is only a precheck. Sniff the prefix and independently cap actual streamed bytes. */
export const readSpreadsheetImportBytes = async (stream: Readable, sizeBytes?: bigint): Promise<Buffer> => {
  const ceiling = Math.max(SPREADSHEET_LIMITS.maxImportBytes, SPREADSHEET_LIMITS.maxCsvImportBytes)
  const fail = (maxBytes: number): never => { throw tooLarge('That workbook is too large to import', { maxBytes }) }
  const chunks: Buffer[] = []
  let length = 0
  let maxBytes = ceiling
  let prefix = Buffer.alloc(0)
  try {
    if (sizeBytes !== undefined && sizeBytes > BigInt(ceiling)) fail(ceiling)
    for await (const part of stream) {
      const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part as Uint8Array)
      length += chunk.length
      if (length > ceiling) fail(ceiling)
      if (prefix.length < 1024) {
        prefix = Buffer.concat([prefix, chunk.subarray(0, 1024 - prefix.length)])
        if (detectWorkbookFormat(prefix) === 'xlsx') maxBytes = SPREADSHEET_LIMITS.maxImportBytes
      }
      if (length > maxBytes || (sizeBytes !== undefined && sizeBytes > BigInt(maxBytes))) fail(maxBytes)
      chunks.push(chunk)
    }
    return Buffer.concat(chunks, length)
  } finally {
    stream.destroy()
  }
}
