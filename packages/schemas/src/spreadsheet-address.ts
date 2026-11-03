import { z } from 'zod'

// Spreadsheet addressing: grid bounds, the normalised selection and the A1
// helpers. Its own module so collaboration-presence.ts can use a selection
// without importing spreadsheet.ts, which itself depends on that module.
// Re-exported from spreadsheet.ts, so callers never import this file directly.

export const SPREADSHEET_MAX_ROWS = 1_048_576
export const SPREADSHEET_MAX_COLUMNS = 16_384

// ---------------------------------------------------------------- A1 helpers

const COLUMN_LABEL = /^[A-Z]{1,3}$/

export function columnIndexToLabel(index: number): string {
  if (!Number.isInteger(index) || index < 1 || index > SPREADSHEET_MAX_COLUMNS) {
    throw new Error(`column index out of range: ${index}`)
  }
  let label = ''
  let remaining = index
  while (remaining > 0) {
    const rest = (remaining - 1) % 26
    label = String.fromCharCode(65 + rest) + label
    remaining = Math.floor((remaining - 1) / 26)
  }
  return label
}

export function columnLabelToIndex(label: string): number {
  const upper = label.toUpperCase()
  if (!COLUMN_LABEL.test(upper)) throw new Error(`not a column label: ${label}`)
  let index = 0
  for (const char of upper) index = index * 26 + (char.charCodeAt(0) - 64)
  if (index > SPREADSHEET_MAX_COLUMNS) throw new Error(`column out of range: ${label}`)
  return index
}

/** `{ r0, c0, r1, c1 }`, 1-based and inclusive, normalised so r0 <= r1. */
export const SpreadsheetSelectionSchema = z
  .object({
    r0: z.number().int().min(1).max(SPREADSHEET_MAX_ROWS),
    c0: z.number().int().min(1).max(SPREADSHEET_MAX_COLUMNS),
    r1: z.number().int().min(1).max(SPREADSHEET_MAX_ROWS),
    c1: z.number().int().min(1).max(SPREADSHEET_MAX_COLUMNS),
  })
  .refine((r) => r.r0 <= r.r1 && r.c0 <= r.c1, {
    message: 'selection must be normalised (r0 <= r1, c0 <= c1)',
  })
export type SpreadsheetSelection = z.infer<typeof SpreadsheetSelectionSchema>

const A1_CELL = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})$/

export const A1Schema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^\$?[A-Za-z]{1,3}\$?[1-9][0-9]{0,6}(:\$?[A-Za-z]{1,3}\$?[1-9][0-9]{0,6})?$/, {
    message: 'expected an A1 cell or range, e.g. B2 or B2:D40',
  })

/** `"B2"` or `"B2:D40"` → a normalised selection. Sheet prefixes are not accepted;
 *  every tool and route takes the sheet separately so a range can never disagree
 *  with the sheet it was addressed to. */
export function parseA1Range(a1: string): SpreadsheetSelection {
  const [start, end] = A1Schema.parse(a1).split(':')
  const first = start ? A1_CELL.exec(start) : null
  if (!first?.[1] || !first[2]) throw new Error(`not an A1 reference: ${a1}`)
  const last = end ? A1_CELL.exec(end) : first
  if (!last?.[1] || !last[2]) throw new Error(`not an A1 reference: ${a1}`)
  const rows = [Number(first[2]), Number(last[2])]
  const cols = [columnLabelToIndex(first[1]), columnLabelToIndex(last[1])]
  const selection = {
    r0: Math.min(...rows),
    c0: Math.min(...cols),
    r1: Math.max(...rows),
    c1: Math.max(...cols),
  }
  return SpreadsheetSelectionSchema.parse(selection)
}

export function formatA1Range(selection: SpreadsheetSelection): string {
  const { r0, c0, r1, c1 } = SpreadsheetSelectionSchema.parse(selection)
  const start = `${columnIndexToLabel(c0)}${r0}`
  return r0 === r1 && c0 === c1 ? start : `${start}:${columnIndexToLabel(c1)}${r1}`
}

export function selectionCellCount(selection: SpreadsheetSelection): number {
  return (selection.r1 - selection.r0 + 1) * (selection.c1 - selection.c0 + 1)
}
