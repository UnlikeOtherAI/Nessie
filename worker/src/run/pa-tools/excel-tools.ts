import {
  appendWorkbookRows,
  CELL_RANGE_PATTERN,
  readWorkbookRange,
  updateWorkbookRange,
} from '@nessie/comms-microsoft'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { serializeMailboxResult } from './mailbox-overflow.js'
import {
  graphTransport, microsoftCredentialFor, recordMicrosoftRead, withGraph, type GraphDependencies,
} from './microsoft-access.js'

/**
 * Excel workbooks on the requesting person's Microsoft connection. Reads take
 * a OneDrive workbook, or a SharePoint one named by its library's `driveId`;
 * writes take OneDrive workbooks only, because `Files.ReadWrite` reaches no
 * further, and each runs only after the person approved its exact values.
 */

const MAX_CELLS = 5_000
const id = z.string().min(1).max(512)
const worksheet = z.string().trim().min(1).max(31)
const cellRange = z.string().regex(CELL_RANGE_PATTERN, 'Use A1-style cells without the sheet, e.g. A1:D20.')
const cell = z.union([z.string().max(32_767), z.number().finite(), z.boolean(), z.null()])

const cellsIn = (address: string): number => {
  const [first, last = first] = address.split(':')
  const read = (ref: string | undefined) => {
    const match = /^([A-Za-z]+)(\d+)$/.exec(ref ?? '')
    const letters = (match?.[1] ?? 'A').toUpperCase()
    return {
      column: [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0),
      row: Number(match?.[2] ?? 1),
    }
  }
  const a = read(first)
  const b = read(last)
  return (Math.abs(b.row - a.row) + 1) * (Math.abs(b.column - a.column) + 1)
}

/** Rows of equal length, inside the cell budget. */
const rows = z.array(z.array(cell).min(1).max(200)).min(1).max(500).superRefine((value, context) => {
  const width = value[0]?.length ?? 0
  if (value.some((row) => row.length !== width)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Every row must have the same number of cells.' })
  }
  if (value.length * width > MAX_CELLS) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: `At most ${MAX_CELLS} cells in one call.` })
  }
})

const RangeReadSchema = z.object({ itemId: id, driveId: id.optional(), worksheet, range: cellRange }).strict()
  .refine((value) => cellsIn(value.range) <= MAX_CELLS, `Read at most ${MAX_CELLS} cells at a time.`)

const RowsAppendSchema = z.object({ itemId: id, worksheet: worksheet.optional(), table: z.string().trim().min(1)
  .max(255).optional(), rows }).strict()
  .refine((value) => Boolean(value.worksheet) !== Boolean(value.table), 'Name either a worksheet or a table.')

const RangeUpdateSchema = z.object({ itemId: id, worksheet, range: cellRange, values: rows }).strict()
  .superRefine((value, context) => {
    if (cellsIn(value.range) !== value.values.length * (value.values[0]?.length ?? 0)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'The values must fill the range exactly.' })
    }
  })

export const runExcelRangeReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = RangeReadSchema.parse(input)
  const credential = await microsoftCredentialFor(context, args.driveId ? 'sharepoint.read' : 'onedrive.read')
  recordMicrosoftRead(context, credential.ownerUserId)
  const range = await withGraph(context, credential, () => readWorkbookRange(graph, credential.accessToken, {
    itemId: args.itemId, ...(args.driveId ? { driveId: args.driveId } : {}), worksheet: args.worksheet,
    address: args.range,
  }))
  return {
    inputSummary: `${args.worksheet}!${args.range}`,
    outputPreview: serializeMailboxResult(range, {
      what: 'workbook range',
      delegateTask: `Read ${args.worksheet}!${args.range} of workbook ${args.itemId} with excel_range_read and `
        + 'report what it shows.',
    }),
    toolName: 'excel_range_read',
  }
}

/** Runs only after the person approved these exact rows (`requiresApproval`). */
export const runExcelRowsAppendTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = RowsAppendSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'excel.write')
  recordMicrosoftRead(context, credential.ownerUserId)
  const appended = await withGraph(context, credential, () => appendWorkbookRows(graph, credential.accessToken, {
    itemId: args.itemId,
    ...(args.worksheet ? { worksheet: args.worksheet } : {}),
    ...(args.table ? { table: args.table } : {}),
    values: args.rows,
  }))
  return {
    inputSummary: `${args.table ?? args.worksheet} +${args.rows.length}`,
    outputPreview: JSON.stringify({ appended: true, ...appended }),
    toolName: 'excel_rows_append',
  }
}

/** Runs only after the person approved these exact values (`requiresApproval`). */
export const runExcelRangeUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GraphDependencies = {},
): Promise<ToolExecutionResult> => {
  const graph = graphTransport(dependencies)
  const args = RangeUpdateSchema.parse(input)
  const credential = await microsoftCredentialFor(context, 'excel.write')
  recordMicrosoftRead(context, credential.ownerUserId)
  const written = await withGraph(context, credential, () => updateWorkbookRange(graph, credential.accessToken, {
    itemId: args.itemId, worksheet: args.worksheet, address: args.range, values: args.values,
  }))
  return {
    inputSummary: `${args.worksheet}!${args.range}`,
    outputPreview: JSON.stringify({ updated: true, address: written.address }),
    toolName: 'excel_range_update',
  }
}
