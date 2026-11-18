import { z } from 'zod'

import {
  TableColumnDefinitionSchema, TableColumnUpdateSchema, TableCreateRequestSchema, TableKeySchema,
} from './columns.js'
import { TableQuerySchema } from './query.js'
import { TableWriteRowsRequestSchema } from './rows.js'

// What the agent tools and their MCP mirrors take: the arguments of each
// `table_*` builtin and `nessie_table_*` tool, parsed once by these shapes on
// both surfaces so the two cannot disagree. A table is named by its key.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "Agent tools"

export const TABLE_TOOL_IDS = [
  'table_list', 'table_describe', 'table_query', 'table_create', 'table_alter', 'table_rows_write', 'table_view_save',
] as const
export type TableToolId = (typeof TABLE_TOOL_IDS)[number]

/** The tools that change a table, its columns, rows or views: each publishes to the table's audience. */
export const TABLE_WRITE_TOOL_IDS: readonly TableToolId[] = [
  'table_create', 'table_alter', 'table_rows_write', 'table_view_save',
]

export const isTableToolId = (value: string): value is TableToolId =>
  (TABLE_TOOL_IDS as readonly string[]).includes(value)

export const TableListToolInputSchema = z.object({}).strict()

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

export const TABLE_TOOL_INPUT_SCHEMAS = {
  table_list: TableListToolInputSchema,
  table_describe: TableDescribeToolInputSchema,
  table_query: TableQueryToolInputSchema,
  table_create: TableCreateToolInputSchema,
  table_alter: TableAlterToolInputSchema,
  table_rows_write: TableRowsWriteToolInputSchema,
  table_view_save: TableViewSaveToolInputSchema,
} as const satisfies Record<TableToolId, z.ZodTypeAny>

/** A parsed call: the tool and its arguments, typed together. */
export type TableToolCall = {
  [K in TableToolId]: { tool: K; input: z.infer<(typeof TABLE_TOOL_INPUT_SCHEMAS)[K]> }
}[TableToolId]
