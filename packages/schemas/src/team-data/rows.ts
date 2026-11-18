import { z } from 'zod'

import { TableColumnKeySchema, TableKeySchema } from './columns.js'
import { TABLE_FIXED_LIMITS, TableCellValueSchema, TableRefusalSchema } from './limits.js'
import { TABLE_QUERY_LIMITS, TablePredicateSchema } from './query.js'

// Row writes: one function, `writeRows`, five modes by id and two by filter.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Row writes"

/** A row id: engine-generated UUID, or the caller's own stable id. */
export const TableRowIdSchema = z.string().min(1).max(200)
export type TableRowId = z.infer<typeof TableRowIdSchema>

/**
 * The columns a write sets, by key, and nothing else. A decimal is accepted
 * as a decimal string or a finite JSON number and always returned as a string.
 */
export const TableRowValuesSchema = z.record(TableColumnKeySchema, TableCellValueSchema)
  .refine((values) => Object.keys(values).length <= 1_000, { message: 'A row sets at most 1,000 columns.' })
export type TableRowValues = z.infer<typeof TableRowValuesSchema>

const IdempotencyKeySchema = z.string().min(1).max(200)
const Rows = <T extends z.ZodTypeAny>(row: T) => z.array(row).min(1).max(TABLE_FIXED_LIMITS.maxRowsPerWrite)
const ExpectedCountSchema = z.number().int().nonnegative().max(TABLE_FIXED_LIMITS.maxRowsPerFilterWrite)
/** Rows where any live text column contains this, whatever the capitals; joined to `where` by `and`. */
const FilterSearchSchema = z.string().min(1).max(TABLE_QUERY_LIMITS.maxSearchLength)

export const TableInsertRowsSchema = z.object({
  table: TableKeySchema,
  mode: z.literal('insert'),
  rows: Rows(z.object({ id: TableRowIdSchema.optional(), values: TableRowValuesSchema }).strict()),
  idempotencyKey: IdempotencyKeySchema.optional(),
}).strict()

export const TableUpdateRowsSchema = z.object({
  table: TableKeySchema,
  mode: z.literal('update'),
  rows: Rows(z.object({
    id: TableRowIdSchema,
    values: TableRowValuesSchema,
    /** Refuses the row if its version moved on, and answers the current row. */
    ifVersion: z.number().int().positive().optional(),
  }).strict()),
  idempotencyKey: IdempotencyKeySchema.optional(),
}).strict()

export const TableUpsertRowsSchema = z.object({
  table: TableKeySchema,
  mode: z.literal('upsert'),
  /** A unique column: a row whose value matches is updated, any other is inserted. */
  on: TableColumnKeySchema,
  rows: Rows(z.object({ values: TableRowValuesSchema }).strict()),
  idempotencyKey: IdempotencyKeySchema.optional(),
}).strict()

export const TableDeleteRowsSchema = z.object({
  table: TableKeySchema,
  mode: z.literal('delete'),
  ids: Rows(TableRowIdSchema),
  idempotencyKey: IdempotencyKeySchema.optional(),
}).strict()

export const TableRestoreRowsSchema = z.object({
  table: TableKeySchema,
  mode: z.literal('restore'),
  ids: Rows(TableRowIdSchema),
}).strict()

/** Every row the filter matches, in one statement; `expectedCount` is the count the caller made first. */
export const TableUpdateWhereSchema = z.object({
  table: TableKeySchema,
  mode: z.literal('updateWhere'),
  where: TablePredicateSchema,
  search: FilterSearchSchema.optional(),
  set: TableRowValuesSchema,
  expectedCount: ExpectedCountSchema,
}).strict()

export const TableDeleteWhereSchema = z.object({
  table: TableKeySchema,
  mode: z.literal('deleteWhere'),
  where: TablePredicateSchema,
  search: FilterSearchSchema.optional(),
  expectedCount: ExpectedCountSchema,
}).strict()

export const TableWriteRowsRequestSchema = z.discriminatedUnion('mode', [
  TableInsertRowsSchema,
  TableUpdateRowsSchema,
  TableUpsertRowsSchema,
  TableDeleteRowsSchema,
  TableRestoreRowsSchema,
  TableUpdateWhereSchema,
  TableDeleteWhereSchema,
])
export type TableWriteRowsRequest = z.infer<typeof TableWriteRowsRequestSchema>
export type TableWriteMode = TableWriteRowsRequest['mode']

/** A row as served: its id, its version (for `ifVersion`) and the values a query selected, by field key. */
export const TableRowSchema = z.object({
  id: TableRowIdSchema,
  version: z.number().int().positive(),
  values: z.record(TableKeySchema, TableCellValueSchema),
}).strict()
export type TableRow = z.infer<typeof TableRowSchema>

/** Who did something: `user:<id>`, `agent:<id>` or `system`, with the name resolved when read. */
export const TableActorDisplaySchema = z.object({
  actor: z.string().min(1).max(200),
  kind: z.enum(['user', 'agent', 'system']),
  id: z.string().min(1).max(200).nullable(),
  name: z.string().max(200).nullable(),
}).strict()
export type TableActorDisplay = z.infer<typeof TableActorDisplaySchema>

/**
 * One row's outcome. A refused row names the column and the rule in
 * `error`; a `version_conflict` also answers the row as it is now, so the
 * caller re-reads instead of guessing.
 */
export const TableRowOutcomeSchema = z.object({
  id: TableRowIdSchema.nullable(),
  status: z.enum(['accepted', 'refused']),
  version: z.number().int().positive().nullable(),
  error: TableRefusalSchema.nullable(),
  current: TableRowSchema.optional(),
  /** Who last changed `current`, named for the caller when the answer is served. */
  currentBy: TableActorDisplaySchema.optional(),
}).strict()
export type TableRowOutcome = z.infer<typeof TableRowOutcomeSchema>

/**
 * The answer to every mode. A write by filter answers no per-row outcomes:
 * `accepted` is the rows it changed. `rowCount` is the table's live row count
 * after the write. `seq` is the history entry the write appended, which is
 * also what `table.changed` announces.
 */
export const TableWriteRowsResultSchema = z.object({
  outcomes: z.array(TableRowOutcomeSchema).max(TABLE_FIXED_LIMITS.maxRowsPerWrite),
  accepted: z.number().int().nonnegative(),
  refused: z.number().int().nonnegative(),
  rowCount: z.number().int().nonnegative(),
  seq: z.number().int().positive().nullable(),
}).strict()
export type TableWriteRowsResult = z.infer<typeof TableWriteRowsResultSchema>
