import {
  appendSheetRows,
  describeSpreadsheet,
  googleSheetUrl,
  readSheetRange,
  updateSheetRange,
  type SheetRows,
} from '@nessie/comms-google'
import type { GoogleCapabilityId } from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { loadGoogleCredential, recordGoogleRead, resolveGoogleActingUserId } from './google-access.js'
import { googleFetch } from './google-fetch.js'
import { callGoogle, fileIdFrom, type GoogleFileToolDependencies } from './google-file-common.js'

/**
 * Google Sheets: list a spreadsheet's tabs, read a range, add rows, replace a
 * range. The writes reach this handler only after the person approved the
 * exact call; the bounds below keep every cell of one write on one approval
 * card, so what was approved is all of what is written.
 */

export const SHEET_WRITE_MAX_ROWS = 500
export const SHEET_WRITE_MAX_CELLS = 2_000
export const SHEET_WRITE_MAX_CHARS = 20_000
/** A range read's rows as they fit one tool result; the rest is read with a narrower range. */
const SHEET_READ_MAX_CHARS = 12_000

const Cell = z.union([z.string().max(5_000), z.number().finite(), z.boolean()])
const Rows = z.array(z.array(Cell).max(200)).min(1).max(SHEET_WRITE_MAX_ROWS)
  .refine((rows) => rows.reduce((count, row) => count + row.length, 0) <= SHEET_WRITE_MAX_CELLS,
    `A write may hold at most ${SHEET_WRITE_MAX_CELLS} cells; split it into several.`)
  .refine((rows) => JSON.stringify(rows).length <= SHEET_WRITE_MAX_CHARS,
    `A write may hold at most ${SHEET_WRITE_MAX_CHARS} characters; split it into several.`)

const Range = z.string().trim().min(1).max(200)
const SpreadsheetRef = z.string().min(1).max(2000)
const ReadSchema = z.object({ spreadsheet: SpreadsheetRef, range: Range.optional() }).strict()
const WriteSchema = z.object({ spreadsheet: SpreadsheetRef, range: Range, rows: Rows }).strict()

const access = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: GoogleCapabilityId,
  dependencies: GoogleFileToolDependencies,
) => {
  const userId = resolveGoogleActingUserId(context)
  const credential = await (dependencies.credentialFor ?? loadGoogleCredential)(context, capabilityId, userId)
  recordGoogleRead(context, credential.ownerUserId)
  return {
    fetchImpl: dependencies.fetchImpl ?? googleFetch,
    scope: { capabilityId, ownerUserId: credential.ownerUserId, product: 'sheets' as const },
    token: credential.credential.accessToken,
  }
}

/** Whole rows from the top until the result would outgrow one turn, and how many were left out. */
const fittingRows = (rows: SheetRows): { kept: SheetRows; withheld: number } => {
  const kept: SheetRows = []
  let size = 2
  for (const row of rows) {
    size += JSON.stringify(row).length + 1
    if (size > SHEET_READ_MAX_CHARS) break
    kept.push(row)
  }
  return { kept, withheld: rows.length - kept.length }
}

export const runGoogleSheetsReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = ReadSchema.parse(input)
  const spreadsheetId = fileIdFrom(args.spreadsheet, 'Google Sheet')
  const sheets = await access(context, 'sheets.read', dependencies)
  if (!args.range) {
    const described = await callGoogle(context, sheets.scope, () =>
      describeSpreadsheet(sheets.fetchImpl, sheets.token, spreadsheetId))
    return {
      inputSummary: `spreadsheet=${spreadsheetId}`,
      outputPreview: JSON.stringify({ ...described, note: 'Read a tab with a range such as "<tab>!A1:F50".' }),
      toolName: 'google_sheets_read',
    }
  }
  const range = args.range
  const read = await callGoogle(context, sheets.scope, () =>
    readSheetRange(sheets.fetchImpl, sheets.token, { range, spreadsheetId }))
  const { kept, withheld } = fittingRows(read.rows)
  return {
    inputSummary: `spreadsheet=${spreadsheetId} range=${range}`,
    outputPreview: JSON.stringify({
      range: read.range,
      rows: kept,
      ...(read.rows.length === 0 ? { note: 'Those cells are empty.' } : {}),
      ...(withheld > 0
        ? { note: `${withheld} more rows are not shown. Read them with a range that starts below the last row shown.` }
        : {}),
    }),
    toolName: 'google_sheets_read',
  }
}

const runWrite = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies,
  mode: 'append' | 'update',
): Promise<ToolExecutionResult> => {
  const args = WriteSchema.parse(input)
  const spreadsheetId = fileIdFrom(args.spreadsheet, 'Google Sheet')
  const sheets = await access(context, 'sheets.write', dependencies)
  const write = mode === 'append' ? appendSheetRows : updateSheetRange
  const result = await callGoogle(context, sheets.scope, () =>
    write(sheets.fetchImpl, sheets.token, { range: args.range, rows: args.rows, spreadsheetId }))
  return {
    inputSummary: `spreadsheet=${spreadsheetId} range=${args.range}`,
    outputPreview: JSON.stringify({ ...result, url: googleSheetUrl(spreadsheetId) }),
    toolName: mode === 'append' ? 'google_sheets_append' : 'google_sheets_update',
  }
}

export const runGoogleSheetsAppendTool = (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => runWrite(context, input, dependencies, 'append')

export const runGoogleSheetsUpdateTool = (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies = {},
): Promise<ToolExecutionResult> => runWrite(context, input, dependencies, 'update')
