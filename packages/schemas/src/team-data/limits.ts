import { z } from 'zod'

// Team databases ("Tables"): the limits and the one refusal shape every
// surface shares — the API, the agent tools and the MCP tools.
// docs/plans/2026-11-17-team-databases/data-and-queries.md

/** Fixed limits. The four configurable ones are `TableLimitsSchema`, from settings. */
export const TABLE_FIXED_LIMITS = {
  /** Text in one cell, in UTF-8 bytes. */
  maxCellTextBytes: 32 * 1024,
  /** Rows one `writeRows` call may name. */
  maxRowsPerWrite: 500,
  /** Rows one `updateWhere` or `deleteWhere` may change. */
  maxRowsPerFilterWrite: 50_000,
  /** A query's time inside its read-only transaction. */
  queryTimeoutMs: 10_000,
  /** Rows a person's grid loads at a time. */
  gridPageRows: 200,
  /** Rows and cells one agent call may receive. */
  agentMaxRows: 200,
  agentMaxCells: 5_000,
  /** Removed columns, deleted rows and deleted tables are kept this long. */
  binRetentionDays: 30,
  /** An idempotency key is answered from its first result for this long. */
  idempotencyRetentionHours: 24,
  /** Choices one Choice column may hold, and distinct values a conversion to Choice may find. */
  maxChoices: 200,
  /** Examples a refusal or a type-change preview carries. */
  maxExamples: 20,
  /** Ids of the affected rows a refusal or a type-change preview carries, so the grid can show them. */
  maxExampleRowIds: 100,
  /** A change of up to this many rows keeps each changed cell's before and after in the history. */
  historyCellDetailRows: 20,
  /** Rows an import samples to suggest types, and skipped rows it records. */
  importSampleRows: 200,
  importMaxSkippedRecorded: 1_000,
  /** Rows an import inserts per transaction. */
  importBatchRows: 500,
} as const

/** The configurable limits (`NESSIE_TEAM_DATA_MAX_*`), served with every list and table. */
export const TableLimitsSchema = z.object({
  maxTables: z.number().int().positive(),
  maxColumns: z.number().int().positive(),
  maxRows: z.number().int().positive(),
  maxBytes: z.number().int().positive(),
}).strict()
export type TableLimits = z.infer<typeof TableLimitsSchema>

export const TABLE_DEFAULT_LIMITS: TableLimits = {
  maxTables: 200,
  maxColumns: 300,
  maxRows: 250_000,
  maxBytes: 2 * 1024 * 1024 * 1024,
}

/**
 * The codes a refusal may carry. The interface maps each to its own
 * translated sentence and never shows a server `message`, so a new code is
 * added here first.
 */
export const TABLE_REFUSAL_CODES = [
  // The database itself.
  'database_being_created',
  'database_unavailable',
  'database_moving',
  'busy',
  // Not found, or not the caller's to read: one answer for both.
  'not_available',
  // The query document.
  'invalid_document',
  'unknown_field',
  'unknown_table',
  'operator_not_allowed',
  'kind_mismatch',
  'too_many_nodes',
  'too_deep',
  'too_many_items',
  'too_many_values',
  'document_too_large',
  'invalid_cursor',
  'query_too_slow',
  // Tables and columns.
  'key_taken',
  'reserved_key',
  'invalid_options',
  'choice_in_use',
  'unconvertible_values',
  'empty_required_cells',
  'repeated_values',
  'required_needs_default',
  'widen_needs_person',
  // Rows.
  'unknown_column',
  'invalid_value',
  'unknown_choice',
  'required_value',
  'duplicate_value',
  'unknown_row',
  'version_conflict',
  'count_mismatch',
  'upsert_needs_unique',
  // Limits.
  'limit_tables',
  'limit_columns',
  'limit_rows',
  'limit_bytes',
  'limit_cell_text',
  'limit_rows_per_write',
  'limit_filter_rows',
  // Import and export.
  'unsupported_file',
  'unreadable_file',
  'import_too_many_rows',
] as const
export const TableRefusalCodeSchema = z.enum(TABLE_REFUSAL_CODES)
export type TableRefusalCode = z.infer<typeof TableRefusalCodeSchema>

/** A cell's value on the wire: `null` is an empty cell in every kind. */
export const TableCellValueSchema = z.union([z.string(), z.number().finite(), z.boolean(), z.null()])
export type TableCellValue = z.infer<typeof TableCellValueSchema>

/**
 * The one refusal shape. `path` is a JSON pointer to the offending part
 * (`""` for the request as a whole); `message` is a sentence a person or a
 * model can act on; `alternatives` lists what is allowed instead.
 *
 * `count` and `examples` carry what several refusals promise beside the
 * sentence: the empty cells or rows a column change would touch, the real
 * row count `expectedCount` missed, the repeated values a unique column
 * found, the values a type change cannot convert. `rowIds` names up to 100
 * of the rows behind them.
 */
export const TableRefusalSchema = z.object({
  code: TableRefusalCodeSchema,
  path: z.string().max(1_000),
  message: z.string().min(1).max(2_000),
  alternatives: z.array(z.string().max(200)).max(400).optional(),
  count: z.number().int().nonnegative().optional(),
  examples: z.array(TableCellValueSchema).max(TABLE_FIXED_LIMITS.maxExamples).optional(),
  /** The rows a column change would touch: empty cells for `required`, repeats for `unique`, failures for a type. */
  rowIds: z.array(z.string().min(1).max(200)).max(TABLE_FIXED_LIMITS.maxExampleRowIds).optional(),
}).strict()
export type TableRefusal = z.infer<typeof TableRefusalSchema>

/** Why a team's database could not be created; shown to owners and admins only. */
export const TEAM_DATABASE_FAILURE_CODES = ['permission', 'server_unreachable', 'capacity', 'unknown'] as const
export const TeamDatabaseFailureCodeSchema = z.enum(TEAM_DATABASE_FAILURE_CODES)
export type TeamDatabaseFailureCode = z.infer<typeof TeamDatabaseFailureCodeSchema>

/** What a list answers about the team's database. Listing never creates one. */
export const TEAM_DATABASE_STATES = ['none', 'creating', 'ready', 'failed'] as const
export const TeamDatabaseStateSchema = z.enum(TEAM_DATABASE_STATES)
export type TeamDatabaseWireState = z.infer<typeof TeamDatabaseStateSchema>
