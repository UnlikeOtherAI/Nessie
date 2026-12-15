import { z } from 'zod'

import {
  TableColumnDefinitionSchema, TableColumnUpdateSchema, TableCreateRequestSchema, TableKeySchema,
} from './columns.js'
import {
  TableImportFileRequestSchema, TableImportFirstRowIsHeadingsSchema, TableImportMappingEntrySchema,
} from './api.js'
import { TableQuerySchema } from './query.js'
import { TableWriteRowsRequestSchema } from './rows.js'

// What the agent tools and their MCP mirrors take: the arguments of each
// `table_*` builtin and `nessie_table_*` tool, parsed once by these shapes on
// both surfaces so the two cannot disagree. A table is named by its key.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "Agent tools"

export const TABLE_TOOL_IDS = [
  'table_list', 'table_describe', 'table_query', 'table_create', 'table_alter', 'table_rows_write', 'table_import',
  'table_export', 'table_view_save',
] as const
export type TableToolId = (typeof TABLE_TOOL_IDS)[number]

/**
 * The tools that change a table, its columns, rows or views: each publishes to
 * the table's audience. `table_import` is one only when it starts an import
 * (`isTableWriteCall`); its preview and progress calls read.
 */
export const TABLE_WRITE_TOOL_IDS: readonly TableToolId[] = [
  'table_create', 'table_alter', 'table_rows_write', 'table_view_save',
]

/** Whether this call changes a table: a write tool, or `table_import` with `start: true`. */
export const isTableWriteCall = (tool: string, args: Record<string, unknown> = {}): boolean =>
  (TABLE_WRITE_TOOL_IDS as readonly string[]).includes(tool) || (tool === 'table_import' && args.start === true)

export const isTableToolId = (value: string): value is TableToolId =>
  (TABLE_TOOL_IDS as readonly string[]).includes(value)

export const TableListToolInputSchema = z.object({ projectId: z.string().uuid().optional() }).strict()

export const TableDescribeToolInputSchema = z.object({ table: TableKeySchema }).strict()

/** One query document; its `from` names the table. */
export const TableQueryToolInputSchema = z.object({ query: TableQuerySchema }).strict()

/** A new table: its name, what a row is, its columns, and optionally the project it is limited to. */
export const TableCreateToolInputSchema = TableCreateRequestSchema.omit({ key: true })

/** A column by its key, or by its id (a removed column's id, from the call that removed it). */
const ColumnRefSchema = z.string().min(1).max(200)

const UpdateColumnFields = TableColumnUpdateSchema.shape

/** One change to a table's structure a call. No action changes who can see a table: that is a person's. */
export const TableAlterToolInputSchema = z.discriminatedUnion('action', [
  z.object({ table: TableKeySchema, action: z.literal('add_column'), column: TableColumnDefinitionSchema }).strict(),
  z.object({ table: TableKeySchema, action: z.literal('update_column'), column: ColumnRefSchema,
    ...UpdateColumnFields }).strict(),
  z.object({ table: TableKeySchema, action: z.literal('remove_column'), column: ColumnRefSchema }).strict(),
  z.object({ table: TableKeySchema, action: z.literal('restore_column'), column: ColumnRefSchema }).strict(),
  z.object({ table: TableKeySchema, action: z.literal('update_table'), name: UpdateColumnFields.name,
    description: UpdateColumnFields.description }).strict(),
  z.object({ table: TableKeySchema, action: z.literal('delete_table') }).strict(),
  z.object({ table: TableKeySchema, action: z.literal('restore_table') }).strict(),
])
export type TableAlterToolInput = z.infer<typeof TableAlterToolInputSchema>

/** `writeRows` in any mode, the table named by its key. */
export const TableRowsWriteToolInputSchema = TableWriteRowsRequestSchema

/** Save a query as a named view of its table; `viewId` replaces that view. */
export const TableViewSaveToolInputSchema = z.object({
  table: TableKeySchema,
  name: z.string().trim().min(1).max(200),
  query: TableQuerySchema,
  viewId: z.string().uuid().optional(),
}).strict()

/** `table_import`'s heading-row switch, as the plan words it; `nessie_table_import` describes it the same way. */
export const TABLE_IMPORT_FIRST_ROW_DESCRIPTION = 'Set false when the file has no heading row. Its first row is '
  + 'then data, and columns are named Column 1, Column 2 and so on unless your mapping names them.'

/**
 * An import in three calls: the source alone answers the proposal, `start`
 * with the source starts it (with `columns` correcting the proposal), and the
 * import's id alone reports progress and the skipped rows.
 */
export const TableImportToolInputSchema = z.object({
  source: TableImportFileRequestSchema.optional(),
  importId: z.string().uuid().optional(),
  start: z.boolean().optional(),
  /** False when the file has no heading row: its first row is data. True when absent. */
  firstRowIsHeadings: TableImportFirstRowIsHeadingsSchema.optional(),
  /** A new table's name, or `intoTable`, the table to add the rows to. */
  name: z.string().trim().min(1).max(200).optional(),
  intoTable: TableKeySchema.optional(),
  /** The reviewed mapping; the proposal's own columns when absent. */
  columns: z.array(TableImportMappingEntrySchema).min(1).max(1_000).optional(),
}).strict()
  .refine((input) => input.importId !== undefined || input.source !== undefined, {
    message: 'Name the file to import as "source", or pass the "importId" of an import to report on.',
  })
  .refine((input) => !input.start || (input.source !== undefined && input.importId === undefined), {
    message: 'Start an import with its "source", without an "importId".', path: ['start'],
  })
  .refine((input) => !input.start || (input.name === undefined) !== (input.intoTable === undefined), {
    message: 'Name a new table, or the table to add the rows to, not both.', path: ['name'],
  })
export type TableImportToolInput = z.infer<typeof TableImportToolInputSchema>

/** Where an export goes: a folder of Documents, by its space and, optionally, a parent page. */
export const TableExportSaveToSchema = z.object({
  spaceId: z.string().uuid(),
  parentPageId: z.string().uuid().optional(),
}).strict()

/** A whole table, or every row a query matches, as a CSV or Excel file. */
export const TableExportToolInputSchema = z.object({
  table: TableKeySchema,
  query: TableQuerySchema.optional(),
  format: z.enum(['csv', 'xlsx']),
  saveTo: TableExportSaveToSchema.optional(),
}).strict()
export type TableExportToolInput = z.infer<typeof TableExportToolInputSchema>

export const TABLE_TOOL_INPUT_SCHEMAS = {
  table_list: TableListToolInputSchema,
  table_describe: TableDescribeToolInputSchema,
  table_query: TableQueryToolInputSchema,
  table_create: TableCreateToolInputSchema,
  table_alter: TableAlterToolInputSchema,
  table_rows_write: TableRowsWriteToolInputSchema,
  table_import: TableImportToolInputSchema,
  table_export: TableExportToolInputSchema,
  table_view_save: TableViewSaveToolInputSchema,
} as const satisfies Record<TableToolId, z.ZodTypeAny>

/** A parsed call: the tool and its arguments, typed together. */
export type TableToolCall = {
  [K in TableToolId]: { tool: K; input: z.infer<(typeof TABLE_TOOL_INPUT_SCHEMAS)[K]> }
}[TableToolId]
