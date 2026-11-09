import { z } from 'zod'

import { CollabParticipantSchema } from './collaboration-presence.js'
import {
  SPREADSHEET_MAX_COLUMNS,
  SPREADSHEET_MAX_ROWS,
  SpreadsheetSelectionSchema,
} from './spreadsheet-address.js'

// The shared contract every spreadsheet surface codes against: the admin pane,
// the API write door, the worker's builtin tools and the MCP server. IronCalc
// addresses cells 1-based (row 1, column 1 = A) and sheets by index; this
// contract keeps that addressing and the A1 helpers translate at the edges.
//
// docs/plans/2026-09-15-spreadsheets-ironcalc/storage-and-concurrency.md

/** The one pinned engine pair: @ironcalc/wasm 0.8.4 + @ironcalc/nodejs 0.8.3. */
export const SPREADSHEET_ENGINE_VERSION = '0.8.3'

export const SPREADSHEET_LIMITS = {
  maxSheets: 50,
  maxCellsPerRead: 10_000,
  maxCellsPerWrite: 10_000,
  maxBatchBytes: 4_000_000,
  maxCellTextChars: 32_000,
  maxDraftChars: 256,
  maxPresenceFramesPerSecond: 10,
  opsCatchUpPageSize: 200,
  compactEveryBatches: 200,
  compactAfterIdleMs: 300_000,
  opsRetentionDays: 30,
  hotSnapshotEveryBatches: 25,
  modelCacheMaxBytes: 256 * 1024 * 1024,
  modelCacheIdleMs: 600_000,
  destructiveRowsThreshold: 100,
  destructiveCellsThreshold: 1_000,
  maxTouchedRectangles: 64,
  maxIntentsPerBatch: 200,
  /** Compressed upload size for an imported workbook. */
  maxImportBytes: 16 * 1024 * 1024,
  /** Declared uncompressed size across the package (~2 M cells, ~1.7 GB RSS).
   *  File size is the wrong cap: sheet XML decompresses about 11:1, so a
   *  64 MiB file can need roughly 15 GB. The engine has no cap of its own. */
  maxImportUncompressedBytes: 256 * 1024 * 1024,
  /** A CSV is not compressed, so its own cap is lower. */
  maxCsvImportBytes: 32 * 1024 * 1024,
} as const

export * from './spreadsheet-address.js'

// ------------------------------------------------------------------- actors

/** Moved to `collaboration-presence.ts`; re-exported here for one release. */
export { PRESENCE_PALETTE, presenceColorFor } from './collaboration-presence.js'

/** The writer of a journal batch (`sheet.ops`). Presence uses `CollabParticipant`. */
export const SpreadsheetActorSchema = z.object({
  type: z.enum(['user', 'agent']),
  id: z.string().min(1).max(200),
  displayName: z.string().min(1).max(200).nullable(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  agentId: z.string().uuid().optional(),
  runId: z.string().uuid().optional(),
})
export type SpreadsheetActor = z.infer<typeof SpreadsheetActorSchema>

// ------------------------------------------------------------------- batches

export const SPREADSHEET_STRUCTURAL_KINDS = [
  'insertRows',
  'deleteRows',
  'insertColumns',
  'deleteColumns',
  'moveRows',
  'moveColumns',
  'sort',
  'addSheet',
  'deleteSheet',
  'renameSheet',
  'moveSheet',
  /**
   * Not an edit anybody can apply: the workbook was replaced wholesale by a
   * version. The batch carries no diffs and its only job is to tell every open
   * pane to bootstrap again (`realtime-and-presence.md` rule 3).
   *
   * It has to be in this enum because the restore path writes it to
   * `spreadsheet_op_batches.structural_kind` and publishes it on the live
   * lane, and both the publish door and the client validate the batch against
   * this list — a value missing from it is refused *after* the restore has
   * already landed, which is the worst possible moment.
   */
  'restore',
] as const
export const SpreadsheetStructuralKindSchema = z.enum(SPREADSHEET_STRUCTURAL_KINDS)
export type SpreadsheetStructuralKind = (typeof SPREADSHEET_STRUCTURAL_KINDS)[number]

export const SpreadsheetRectangleSchema = z.object({
  sheet: z.number().int().min(0),
  r0: z.number().int().min(1),
  c0: z.number().int().min(1),
  r1: z.number().int().min(1),
  c1: z.number().int().min(1),
})
export type SpreadsheetRectangle = z.infer<typeof SpreadsheetRectangleSchema>

/** What the browser recorded itself doing, so a refused batch can be replayed
 *  against a moved grid. Server-built batches carry no intents. */
export const SpreadsheetIntentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('setUserInput'),
    sheet: z.number().int().min(0),
    row: z.number().int().min(1),
    column: z.number().int().min(1),
    value: z.string().max(SPREADSHEET_LIMITS.maxCellTextChars),
  }),
  z.object({
    kind: z.literal('updateRangeStyle'),
    sheet: z.number().int().min(0),
    range: SpreadsheetSelectionSchema,
    stylePath: z.string().min(1).max(64),
    value: z.string().max(200),
  }),
  z.object({
    kind: z.enum(['rangeClearAll', 'rangeClearContents', 'rangeClearFormatting']),
    sheet: z.number().int().min(0),
    range: SpreadsheetSelectionSchema,
  }),
  z.object({
    kind: z.enum(['insertRows', 'deleteRows']),
    sheet: z.number().int().min(0),
    row: z.number().int().min(1),
    count: z.number().int().min(1).max(10_000),
  }),
  z.object({
    kind: z.enum(['insertColumns', 'deleteColumns']),
    sheet: z.number().int().min(0),
    column: z.number().int().min(1),
    count: z.number().int().min(1).max(10_000),
  }),
  z.object({
    kind: z.enum(['moveRows', 'moveColumns']),
    sheet: z.number().int().min(0),
    start: z.number().int().min(1),
    count: z.number().int().min(1).max(10_000),
    delta: z.number().int(),
  }),
  z.object({
    kind: z.enum(['setRowsHidden', 'setColumnsHidden']),
    sheet: z.number().int().min(0),
    start: z.number().int().min(1),
    end: z.number().int().min(1),
    hidden: z.boolean(),
  }),
  z.object({
    kind: z.enum(['setRowsHeight', 'setColumnsWidth']),
    sheet: z.number().int().min(0),
    start: z.number().int().min(1),
    end: z.number().int().min(1),
    size: z.number().min(0),
  }),
  z.object({
    kind: z.enum(['setFrozenRowsCount', 'setFrozenColumnsCount']),
    sheet: z.number().int().min(0),
    count: z.number().int().min(0),
  }),
  z.object({
    kind: z.literal('paste'),
    sheet: z.number().int().min(0),
    row: z.number().int().min(1),
    column: z.number().int().min(1),
    isCut: z.boolean(),
  }),
  z.object({ kind: z.enum(['undo', 'redo']) }),
])
export type SpreadsheetIntent = z.infer<typeof SpreadsheetIntentSchema>

/** Caller-supplied and ADVISORY ONLY: it feeds the structural-conflict check,
 *  the filter remap and audit text, and is never an input to authorization,
 *  tenancy or permission decisions. */
export const SpreadsheetBatchSummarySchema = z.object({
  structuralKind: SpreadsheetStructuralKindSchema.nullable(),
  sheetIndexes: z.array(z.number().int().min(0)).max(SPREADSHEET_LIMITS.maxSheets),
  cellCount: z.number().int().min(0),
  touched: z.array(SpreadsheetRectangleSchema).max(SPREADSHEET_LIMITS.maxTouchedRectangles),
  intents: z.array(SpreadsheetIntentSchema).max(SPREADSHEET_LIMITS.maxIntentsPerBatch).optional(),
})
export type SpreadsheetBatchSummary = z.infer<typeof SpreadsheetBatchSummarySchema>

// Zod's repeated four-character group exhausts browser regexp limits on large
// snapshots (and can overflow V8's stack). Check padding/length structurally
// and scan for invalid alphabet characters, preserving the wire
// format and the original base64 validation issue.
const Base64Schema = z.string().superRefine((value, context) => {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  if (value.length % 4 !== 0 || /[^A-Za-z0-9+/]/.test(value.slice(0, value.length - padding))) {
    context.addIssue({ code: 'invalid_string', validation: 'base64' })
  }
})

export const SpreadsheetOpBatchInputSchema = z.object({
  clientOpId: z.string().uuid(),
  baseSeq: z.number().int().min(0),
  diffs: Base64Schema,
  summary: SpreadsheetBatchSummarySchema,
})
export type SpreadsheetOpBatchInput = z.infer<typeof SpreadsheetOpBatchInputSchema>

export const SpreadsheetAppliedBatchSchema = z.object({
  batchId: z.string().uuid(),
  pageId: z.string().uuid(),
  seq: z.number().int().min(1),
  baseSeq: z.number().int().min(0),
  clientOpId: z.string().uuid(),
  actor: SpreadsheetActorSchema,
  engineVersion: z.string().min(1).max(32),
  /** null when the batch exceeded the fan-out cap: fetch it by seq. */
  diffs: Base64Schema.nullable(),
  structuralKind: SpreadsheetStructuralKindSchema.nullable(),
  sheetIndexes: z.array(z.number().int().min(0)),
  cellCount: z.number().int().min(0),
  /**
   * The row/column intents this batch performed, and nothing else it did.
   *
   * A client that lost a structural race is handed every batch since its
   * `baseSeq` and has to move its own recorded intents through them
   * (`shiftIntents`, `realtime-and-presence.md` rule 4). `structuralKind`
   * alone says *that* rows moved, never *which*, so without this the replay
   * would re-issue every index unchanged — silently landing the edit on the
   * wrong row. Absent on a plain cell batch, and absent on a server-built
   * structural batch (those summaries carry no intents by construction), which
   * the client reads as "cannot be rebased" rather than as "nothing moved".
   *
   * Advisory, exactly like the summary it is derived from: it is never an
   * input to authorization, tenancy or a permission decision.
   */
  structuralIntents: z
    .array(SpreadsheetIntentSchema)
    .max(SPREADSHEET_LIMITS.maxIntentsPerBatch)
    .optional(),
  createdAt: z.string().datetime(),
})
export type SpreadsheetAppliedBatch = z.infer<typeof SpreadsheetAppliedBatchSchema>

// -------------------------------------------------------------------- filter

/**
 * One filter per sheet, persisted in `spreadsheet_heads.filters` keyed by sheet
 * index. IronCalc 0.8 has no autofilter of its own, so the criteria live here
 * and the engine only ever sees the `setRowsHidden` calls they imply.
 *
 * `hiddenRows` is the rows *this filter* hid, and it is load-bearing rather
 * than derived: hidden is not queryable as a boolean in either binding (a
 * hidden row simply reports height 0), so without this list a re-application
 * could not tell its own hide from a person's manual one and would unhide
 * theirs. Column keys are absolute column indexes written as strings, because
 * the model round-trips through JSON.
 *
 * docs/plans/2026-09-15-spreadsheets-ironcalc/storage-and-concurrency.md
 */
export const SpreadsheetFilterModelSchema = z.object({
  /** The filtered block including its header row, which is `range.r0`. */
  range: SpreadsheetSelectionSchema,
  columns: z.record(
    z.string().regex(/^[1-9][0-9]{0,4}$/),
    z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('values'),
        /** Whitelist of formatted values; a row not on it is hidden. */
        values: z.array(z.string().max(SPREADSHEET_LIMITS.maxCellTextChars)).max(10_000),
        blanks: z.boolean(),
      }),
      z.object({
        kind: z.literal('condition'),
        op: z.enum([
          'eq',
          'ne',
          'gt',
          'gte',
          'lt',
          'lte',
          'contains',
          'notContains',
          'startsWith',
          'endsWith',
          'empty',
          'notEmpty',
          'between',
        ]),
        value: z.union([z.string().max(SPREADSHEET_LIMITS.maxCellTextChars), z.number()]).optional(),
        value2: z.union([z.string().max(SPREADSHEET_LIMITS.maxCellTextChars), z.number()]).optional(),
        caseSensitive: z.boolean().optional(),
      }),
    ]),
  ),
  sort: z
    .object({
      column: z.number().int().min(1).max(SPREADSHEET_MAX_COLUMNS),
      direction: z.enum(['asc', 'desc']),
    })
    .optional(),
  /** Rows this filter hid, so a re-application never unhides a manual hide. */
  hiddenRows: z.array(z.number().int().min(1).max(SPREADSHEET_MAX_ROWS)).max(SPREADSHEET_MAX_ROWS),
  appliedAtSeq: z.string(),
})
export type SpreadsheetFilterModel = z.infer<typeof SpreadsheetFilterModelSchema>

// ------------------------------------------------------------------ presence

/**
 * @deprecated The pre-collab `sheet.presence` wire. Kept for one release so
 * the admin reader can adapt an old replica's frame through
 * `spreadsheetFrameToCollab`; nothing writes it any more. New code uses
 * `CollabPresenceFrameSchema` (`collaboration-presence.ts`).
 */
export const SpreadsheetPresenceFrameSchema = z.object({
  clientId: z.string().min(1).max(64),
  sheet: z.number().int().min(0),
  selection: SpreadsheetSelectionSchema,
  cursor: z.object({ r: z.number().int().min(1), c: z.number().int().min(1) }).nullable(),
  draft: z
    .object({
      r: z.number().int().min(1),
      c: z.number().int().min(1),
      text: z.string().max(SPREADSHEET_LIMITS.maxDraftChars),
    })
    .nullable(),
  ts: z.string().datetime(),
})
export type SpreadsheetPresenceFrame = z.infer<typeof SpreadsheetPresenceFrameSchema>

/** @deprecated See `SpreadsheetPresenceFrameSchema`. */
export const SpreadsheetPresenceEventSchema = SpreadsheetPresenceFrameSchema.extend({
  pageId: z.string().uuid(),
  actor: SpreadsheetActorSchema,
  sheetName: z.string().max(200),
})
export type SpreadsheetPresenceEvent = z.infer<typeof SpreadsheetPresenceEventSchema>

// ----------------------------------------------------------------- bootstrap

export const SpreadsheetSheetInfoSchema = z.object({
  index: z.number().int().min(0),
  name: z.string().min(1).max(200),
  hidden: z.boolean(),
  color: z.string().nullable(),
})
export type SpreadsheetSheetInfo = z.infer<typeof SpreadsheetSheetInfoSchema>

export const SpreadsheetBootstrapSchema = z.object({
  pageId: z.string().uuid(),
  title: z.string(),
  revision: z.number().int().min(0),
  engineVersion: z.string().min(1).max(32),
  headSeq: z.number().int().min(0),
  snapshot: z.object({ seq: z.number().int().min(0), bytes: Base64Schema }),
  batches: z.array(SpreadsheetAppliedBatchSchema),
  sheets: z.array(SpreadsheetSheetInfoSchema),
  viewer: z.object({
    canWrite: z.boolean(),
    /** The viewer as collaboration presence names them. */
    actor: CollabParticipantSchema,
  }),
})
export type SpreadsheetBootstrap = z.infer<typeof SpreadsheetBootstrapSchema>

export const SPREADSHEET_ERROR_CODES = {
  engineMismatch: 'SPREADSHEET_ENGINE_MISMATCH',
  structuralConflict: 'SPREADSHEET_STRUCTURAL_CONFLICT',
  batchRejected: 'SPREADSHEET_BATCH_REJECTED',
  engineUnavailable: 'SPREADSHEET_ENGINE_UNAVAILABLE',
  tooLarge: 'SPREADSHEET_TOO_LARGE',
  unsupportedFeature: 'SPREADSHEET_UNSUPPORTED_FEATURE',
} as const
