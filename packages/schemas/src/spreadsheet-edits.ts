import { z } from 'zod'

import {
  SPREADSHEET_LIMITS,
  SPREADSHEET_MAX_COLUMNS,
  SPREADSHEET_MAX_ROWS,
  SpreadsheetSelectionSchema,
} from './spreadsheet.js'

// The typed write door for a person whose client has no spreadsheet engine.
//
// The web pane runs IronCalc in the browser and submits the engine's own diff
// bytes (`SpreadsheetOpBatchInputSchema`). The iOS and Android apps do not, so
// they say *what the person did* and the server's engine does it, exactly as it
// does for an agent. Both arrive at the same journal, in the same order, under
// the same lock.
//
// docs/standards/spreadsheets.md

const SheetIndexSchema = z.number().int().min(0).max(SPREADSHEET_LIMITS.maxSheets - 1)
const RowSchema = z.number().int().min(1).max(SPREADSHEET_MAX_ROWS)
const ColumnSchema = z.number().int().min(1).max(SPREADSHEET_MAX_COLUMNS)
const AxisSchema = z.enum(['rows', 'columns'])
const LineSchema = z.number().int().min(1).max(SPREADSHEET_MAX_ROWS)
const LineCountSchema = z.number().int().min(1).max(10_000)
const ColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const SheetNameSchema = z.string().trim().min(1).max(200)

export const SPREADSHEET_BORDER_EDGES = [
  'all', 'outer', 'inner', 'top', 'right', 'bottom', 'left', 'none',
] as const
export type SpreadsheetBorderEdges = (typeof SPREADSHEET_BORDER_EDGES)[number]

/** Every property is optional; `null` on a colour takes the colour away. */
export const SpreadsheetEditStyleSchema = z.object({
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  fontColor: ColorSchema.nullable().optional(),
  background: ColorSchema.nullable().optional(),
  fontSize: z.number().int().min(1).max(400).optional(),
  hAlign: z.enum(['general', 'left', 'center', 'right']).optional(),
  vAlign: z.enum(['top', 'center', 'bottom']).optional(),
  wrap: z.boolean().optional(),
  numberFormat: z.string().min(1).max(200).optional(),
  borders: z.object({
    edges: z.enum(SPREADSHEET_BORDER_EDGES),
    style: z.enum(['thin', 'medium', 'thick', 'double', 'dotted']).default('thin'),
    color: ColorSchema.default('#000000'),
  }).optional(),
}).refine((style) => Object.values(style).some((value) => value !== undefined), {
  message: 'give at least one style property',
})
export type SpreadsheetEditStyle = z.infer<typeof SpreadsheetEditStyleSchema>

export const SpreadsheetEditOperationSchema = z.discriminatedUnion('kind', [
  /** One cell or a pasted block. `''` empties a cell; a leading `=` is a formula. */
  z.object({
    kind: z.literal('setCells'),
    sheet: SheetIndexSchema,
    row: RowSchema,
    column: ColumnSchema,
    values: z.array(z.array(z.string().max(SPREADSHEET_LIMITS.maxCellTextChars)).min(1)).min(1),
  }),
  z.object({
    kind: z.literal('clear'),
    sheet: SheetIndexSchema,
    range: SpreadsheetSelectionSchema,
    what: z.enum(['contents', 'formatting', 'all']).default('contents'),
  }),
  z.object({
    kind: z.literal('style'),
    sheet: SheetIndexSchema,
    range: SpreadsheetSelectionSchema,
    style: SpreadsheetEditStyleSchema,
  }),
  /** Copy a block inside the workbook: formulas shift, formatting comes along. */
  z.object({
    kind: z.literal('copy'),
    sheet: SheetIndexSchema,
    range: SpreadsheetSelectionSchema,
    toSheet: SheetIndexSchema,
    toRow: RowSchema,
    toColumn: ColumnSchema,
    cut: z.boolean().default(false),
  }),
  z.object({
    kind: z.literal('setHidden'),
    sheet: SheetIndexSchema,
    axis: AxisSchema,
    start: LineSchema,
    count: LineCountSchema,
    hidden: z.boolean(),
  }),
  z.object({
    kind: z.literal('resize'),
    sheet: SheetIndexSchema,
    axis: AxisSchema,
    start: LineSchema,
    count: LineCountSchema,
    /** Pixels at 100 %, the unit the engine and the web pane use. */
    size: z.number().min(8).max(2_000),
  }),
  z.object({
    kind: z.literal('freeze'),
    sheet: SheetIndexSchema,
    axis: AxisSchema,
    count: z.number().int().min(0).max(1_000),
  }),
  z.object({
    kind: z.enum(['insertLines', 'deleteLines']),
    sheet: SheetIndexSchema,
    axis: AxisSchema,
    start: LineSchema,
    count: LineCountSchema,
  }),
  z.object({
    kind: z.literal('moveLines'),
    sheet: SheetIndexSchema,
    axis: AxisSchema,
    start: LineSchema,
    count: LineCountSchema,
    delta: z.number().int().refine((delta) => delta !== 0, { message: 'delta must not be zero' }),
  }),
  z.object({
    kind: z.literal('sort'),
    sheet: SheetIndexSchema,
    range: SpreadsheetSelectionSchema,
    keys: z.array(z.object({
      column: ColumnSchema,
      direction: z.enum(['asc', 'desc']).default('asc'),
    })).min(1).max(64),
    hasHeader: z.boolean().default(true),
  }),
  z.object({ kind: z.literal('addSheet'), name: SheetNameSchema.optional() }),
  z.object({ kind: z.enum(['duplicateSheet', 'deleteSheet']), sheet: SheetIndexSchema }),
  z.object({ kind: z.literal('renameSheet'), sheet: SheetIndexSchema, name: SheetNameSchema }),
  z.object({ kind: z.literal('moveSheet'), sheet: SheetIndexSchema, to: SheetIndexSchema }),
  z.object({ kind: z.literal('setSheetHidden'), sheet: SheetIndexSchema, hidden: z.boolean() }),
  z.object({ kind: z.literal('setSheetColor'), sheet: SheetIndexSchema, color: ColorSchema.nullable() }),
])
export type SpreadsheetEditOperation = z.infer<typeof SpreadsheetEditOperationSchema>

/** The operations that move rows, columns or sheets under everybody else. */
export const SPREADSHEET_STRUCTURAL_OPERATIONS: ReadonlySet<SpreadsheetEditOperation['kind']> = new Set([
  'insertLines', 'deleteLines', 'moveLines', 'sort',
  'addSheet', 'duplicateSheet', 'deleteSheet', 'renameSheet', 'moveSheet',
])

/** The rectangle the client is showing, so the answer can carry what changed in it. */
export const SpreadsheetEditViewSchema = z.object({
  sheet: SheetIndexSchema,
  range: SpreadsheetSelectionSchema,
})
export type SpreadsheetEditView = z.infer<typeof SpreadsheetEditViewSchema>

const editEnvelope = {
  /** Minted once per change and kept across retries: a replay answers, it does not apply twice. */
  clientOpId: z.string().uuid(),
  view: SpreadsheetEditViewSchema.optional(),
}

export const SpreadsheetEditInputSchema = z.object({
  ...editEnvelope,
  /** The sequence number of the state the person was looking at. */
  baseSeq: z.number().int().min(0),
  /**
   * This client's own changes that landed after `baseSeq` and that the person
   * was already looking at. They are not somebody else's edit to shift over.
   */
  ownOpIds: z.array(z.string().uuid()).max(500).default([]),
  operations: z.array(SpreadsheetEditOperationSchema).min(1).max(100),
}).superRefine((input, context) => {
  // One journal row carries one structural kind, and peers shift their own
  // pending work by exactly that. Two in one batch could not be described.
  if (input.operations.length > 1
    && input.operations.some((operation) => SPREADSHEET_STRUCTURAL_OPERATIONS.has(operation.kind))) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['operations'],
      message: 'a change to rows, columns or sheets travels alone',
    })
  }
})
export type SpreadsheetEditInput = z.infer<typeof SpreadsheetEditInputSchema>

export const SpreadsheetHistoryInputSchema = z.object({
  ...editEnvelope,
  direction: z.enum(['undo', 'redo']),
})
export type SpreadsheetHistoryInput = z.infer<typeof SpreadsheetHistoryInputSchema>

// -------------------------------------------------------------------- answers

const BorderEdgeSchema = z.object({ style: z.string(), color: z.string().nullable() })

/** How one cell looks. A property at its default is left out. */
export const SpreadsheetCellLookSchema = z.object({
  bold: z.literal(true).optional(),
  italic: z.literal(true).optional(),
  underline: z.literal(true).optional(),
  strike: z.literal(true).optional(),
  fontSize: z.number().optional(),
  fontColor: z.string().optional(),
  background: z.string().optional(),
  hAlign: z.string().optional(),
  vAlign: z.string().optional(),
  wrap: z.literal(true).optional(),
  numberFormat: z.string().optional(),
  borders: z.object({
    top: BorderEdgeSchema.optional(),
    right: BorderEdgeSchema.optional(),
    bottom: BorderEdgeSchema.optional(),
    left: BorderEdgeSchema.optional(),
  }).optional(),
})
export type SpreadsheetCellLook = z.infer<typeof SpreadsheetCellLookSchema>

/** One cell that holds something or looks like something. Empty plain cells are not sent. */
export const SpreadsheetWindowCellSchema = z.object({
  row: RowSchema,
  column: ColumnSchema,
  /** What the grid shows. */
  value: z.string(),
  /** What the person typed, when it is not `value`: a formula, an unformatted number. */
  content: z.string().optional(),
  type: z.enum(['number', 'text', 'boolean', 'error', 'empty']),
  /** Index into `looks`; absent for the plain look. */
  look: z.number().int().min(0).optional(),
})
export type SpreadsheetWindowCell = z.infer<typeof SpreadsheetWindowCellSchema>

export const SpreadsheetWindowSchema = z.object({
  headSeq: z.number().int().min(0),
  sheet: SheetIndexSchema,
  range: SpreadsheetSelectionSchema,
  cells: z.array(SpreadsheetWindowCellSchema),
  looks: z.array(SpreadsheetCellLookSchema),
})
export type SpreadsheetWindow = z.infer<typeof SpreadsheetWindowSchema>

/** `size` 0 is hidden: the engine has no other word for it. */
export const SpreadsheetLineRunSchema = z.object({
  start: LineSchema,
  end: LineSchema,
  size: z.number().min(0),
})
export type SpreadsheetLineRun = z.infer<typeof SpreadsheetLineRunSchema>

export const SpreadsheetLayoutSchema = z.object({
  headSeq: z.number().int().min(0),
  canWrite: z.boolean(),
  canUndo: z.boolean(),
  canRedo: z.boolean(),
  sheets: z.array(z.object({
    index: SheetIndexSchema,
    name: z.string(),
    hidden: z.boolean(),
    color: z.string().nullable(),
  })),
  sheet: SheetIndexSchema,
  /** The last row and column holding anything; zero for an empty sheet. */
  extent: z.object({ rows: z.number().int().min(0), columns: z.number().int().min(0) }),
  frozen: z.object({ rows: z.number().int().min(0), columns: z.number().int().min(0) }),
  defaultSize: z.object({ row: z.number(), column: z.number() }),
  /** The font size a cell without `fontSize` in its look is drawn at. */
  defaultFontSize: z.number(),
  /** Only the lines whose size is not the default, as runs, in order. */
  rowSizes: z.array(SpreadsheetLineRunSchema),
  columnSizes: z.array(SpreadsheetLineRunSchema),
})
export type SpreadsheetLayout = z.infer<typeof SpreadsheetLayoutSchema>

export const SpreadsheetEditOutcomeSchema = z.object({
  headSeq: z.number().int().min(0),
  /** The sequence number this change got; null when it changed nothing. */
  seq: z.number().int().min(1).nullable(),
  replayed: z.boolean(),
  noop: z.boolean(),
  /** True when rows, columns, sizes or sheets moved: read the layout again. */
  layoutChanged: z.boolean(),
  /** The cells of `view` that differ now, looks included. Null when no view was sent. */
  changed: SpreadsheetWindowSchema.nullable(),
  canUndo: z.boolean(),
  canRedo: z.boolean(),
  safetyNetVersionId: z.string().nullable(),
})
export type SpreadsheetEditOutcome = z.infer<typeof SpreadsheetEditOutcomeSchema>

/** Refusals only this door gives. The rest are `SPREADSHEET_ERROR_CODES`. */
export const SPREADSHEET_EDIT_ERROR_CODES = {
  nothingToUndo: 'SPREADSHEET_NOTHING_TO_UNDO',
  undoBlocked: 'SPREADSHEET_UNDO_BLOCKED',
  sheetNameTaken: 'SPREADSHEET_SHEET_NAME_TAKEN',
  lastSheet: 'SPREADSHEET_LAST_SHEET',
  numberFormatRefused: 'SPREADSHEET_NUMBER_FORMAT_REFUSED',
} as const
