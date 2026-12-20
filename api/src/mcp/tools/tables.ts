import { isSelectedTeam } from '@nessie/db'
import {
  TABLE_COLUMN_KINDS, TABLE_IMPORT_FIRST_ROW_DESCRIPTION, TABLE_TEXT_FORMATS, TableCreateToolInputSchema,
  TableImportMappingEntrySchema, TableImportFileRequestSchema, TableKeySchema, TableListToolInputSchema,
  TableQuerySchema, TableViewSaveToolInputSchema, type TableAlterToolInput, type TableToolId, type TableWriteMode,
} from '@nessie/schemas'
import {
  TABLE_TOOL_TIME_ZONE, parseTableToolCall, runTableTool, tableToolRefusals,
} from '@nessie/team-data/tools'
import { z, type ZodTypeAny } from 'zod'

import { publishTableChanged } from '../../services/tables/realtime.js'
import { tableViewerFor } from '../../services/tables/viewer.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition, McpToolEffect } from '../tool-context.js'
import { inlineTableFileSchema, mcpTableTransfer, storeExportForPerson, storeInlineImportFile } from './table-transfer.js'

/**
 * The `nessie_table_*` mirrors of the `table_*` builtins
 * (docs/plans/2026-11-17-team-databases/access-and-agents.md → "MCP tools").
 * Each runs the same `@nessie/team-data/tools` call as the builtin, parsed by
 * the same shapes, with the paired person as the actor through the API's
 * table viewer, in the one team this call runs in. A table is the team's
 * data, so it lives under the document scopes, as a spreadsheet does.
 *
 * A paired program's query answers up to 1,000 rows a call, the person's own
 * limit, because the result goes to the person's own program and not into a
 * Nessie run. The shapes here only carry the arguments to the shared parser,
 * which is where they are checked.
 */

const NOT_AVAILABLE = { error: 'Tables are not available on this deployment.' } as const

const table = TableKeySchema.describe('The table\'s key, from nessie_table_list.')
const loose = z.unknown().optional()

const RowMode = z.enum(['insert', 'update', 'upsert', 'delete', 'restore', 'updateWhere', 'deleteWhere'])
const AlterActions = z.enum(['add_column', 'update_column', 'remove_column', 'restore_column', 'update_table',
  'delete_table', 'restore_table'])
type AlterActionName = TableAlterToolInput['action']

/**
 * Which runner a call needs. Removing rows, a column or a table is the delete
 * runner's, and so is a type change that empties values. Every other mode and
 * action keeps or restores data, so it is an ordinary write. Each record covers
 * every mode and action the shared parser accepts, so one added there without a
 * runner does not compile.
 */
const ROW_EFFECT = {
  insert: 'write', update: 'write', upsert: 'write', restore: 'write', updateWhere: 'write',
  delete: 'delete', deleteWhere: 'delete',
} satisfies Record<TableWriteMode, McpToolEffect>
const ALTER_EFFECT = {
  add_column: 'write', update_column: 'write', restore_column: 'write', update_table: 'write', restore_table: 'write',
  remove_column: 'delete', delete_table: 'delete',
} satisfies Record<AlterActionName, McpToolEffect>

const rowWriteEffect: McpToolDefinition['effectForInput'] = ({ mode }) => ROW_EFFECT[mode as TableWriteMode]
const alterEffect: McpToolDefinition['effectForInput'] = ({ action, emptyUnconvertible }) =>
  action === 'update_column' && emptyUnconvertible === true
    ? 'delete' : ALTER_EFFECT[action as AlterActionName]

const tableTool = (
  name: string, title: string, toolId: TableToolId, effect: McpToolEffect, description: string,
  inputSchema: Record<string, ZodTypeAny>, effectForInput?: McpToolDefinition['effectForInput'],
): McpToolDefinition => ({
  name,
  title,
  description,
  effect,
  inputSchema,
  ...(effectForInput ? { effectForInput } : {}),
  run: async (context, input) => {
    // First, before anything opens a team database.
    requireScope(context.scopes, effect === 'read' ? 'documents_read' : 'documents_write')
    if (toolId === 'table_import' && input.source && typeof input.source === 'object' && 'pageId' in input.source) {
      requireScope(context.scopes, 'documents_read')
    }
    const teamData = context.teamData
    if (!teamData?.settings.enabled) return NOT_AVAILABLE
    const actor = context.actorContext
    const teamId = actor.tenant.teamId
    if (actor.actor.actorType !== 'user' || !isSelectedTeam(teamId)) {
      return { error: 'This connection reaches no team, so it reaches no tables.' }
    }
    try {
      const prepared = toolId === 'table_import' ? await storeInlineImportFile(context, input) : input
      if ('error' in prepared) return prepared
      const call = parseTableToolCall(toolId, prepared)
      const viewer = await tableViewerFor(context.prisma, actor, teamId)
      const transfer = mcpTableTransfer(context, actor, teamId)
      const outcome = await runTableTool({ teamData, prisma: context.prisma }, viewer, call,
        { answerLimit: null, timeZone: TABLE_TOOL_TIME_ZONE,
          ...(transfer ? { transfer: { ...transfer, origin: actor } } : {}) })
      if (outcome.changed && context.realtime) {
        // A hint only: a lost one costs a stale screen, never the write.
        await publishTableChanged(context.realtime, { organizationId: actor.tenant.organizationId, teamId },
          outcome.changed).catch((error: unknown) => console.warn('[mcp] table.changed broadcast failed', error))
      }
      if (outcome.file) {
        const table = outcome.result.table as { name: string; projectId: string | null }
        return await storeExportForPerson(context, teamId, outcome.file, table)
      }
      return outcome.result
    } catch (error) {
      const refusals = tableToolRefusals(error)
      if (!refusals?.[0]) throw error
      return { error: refusals[0].message, code: refusals[0].code, refusals }
    }
  },
})

export const tableTools = (): McpToolDefinition[] => [
  tableTool('nessie_table_list', 'List tables', 'table_list', 'read',
    'List the tables in the team\'s database: each table\'s key, name, description, number of rows and columns, '
    + 'and who can see it. Pass projectId from nessie_project_list to show only tables assigned to that project. Use a key with nessie_table_describe, then nessie_table_query.',
    TableListToolInputSchema.shape),
  tableTool('nessie_table_describe', 'Describe a table', 'table_describe', 'read',
    'Describe one table without reading rows: every column\'s key, name, type, description and choices, the '
    + 'number of rows, the saved views and the limits. Call it before you query or write.',
    { table }),
  tableTool('nessie_table_query', 'Query a table', 'table_query', 'read',
    'Run one query document on one table: mode "records" reads rows, mode "aggregate" counts, adds up, '
    + 'averages or finds the least or most, grouped by columns. Filter with "where"; text matching is exact '
    + 'unless "caseInsensitive" is true. Up to 1,000 rows a call; the answer gives "total" and a "cursor".',
    { query: TableQuerySchema }),
  tableTool('nessie_table_create', 'Create a table', 'table_create', 'write',
    `Create a table with a name, one sentence saying what a row is, and typed columns (${TABLE_COLUMN_KINDS.join(', ')}; `
    + `text columns support options.format: ${TABLE_TEXT_FORMATS.join(', ')}). Everyone in the team can see and edit it `
    + 'unless you name a project. The team\'s database is created if it has none.',
    TableCreateToolInputSchema.shape),
  tableTool('nessie_table_alter', 'Change a table', 'table_alter', 'write',
    'Change a table\'s structure, one action a call: add_column, update_column, remove_column, restore_column, '
    + 'update_table, delete_table, restore_table. A type change that would empty values is refused with how '
    + 'many; repeat it with "emptyUnconvertible": true to empty them. Removed columns and deleted tables are '
    + 'kept for 30 days. remove_column, delete_table and "emptyUnconvertible" use the delete runner; every other '
    + 'action uses the write runner.',
    {
      table,
      action: AlterActions,
      column: z.union([z.string(), z.record(z.unknown())]).optional()
        .describe('add_column: the new column. Every other column action: its key, or a removed column\'s id.'),
      name: z.string().optional(),
      key: z.string().optional(),
      description: z.string().optional(),
      kind: z.enum(TABLE_COLUMN_KINDS).optional(),
      options: loose,
      required: z.boolean().optional(),
      unique: z.boolean().optional(),
      emptyUnconvertible: z.boolean().optional(),
    }, alterEffect),
  tableTool('nessie_table_rows_write', 'Write table rows', 'table_rows_write', 'write',
    'Write up to 500 rows in one table. Modes: insert, update (by id), upsert (on a unique column), delete and '
    + 'restore (by id), and updateWhere and deleteWhere (every row a filter matches, with "expectedCount" from '
    + 'a count you made first). Each row answers accepted or refused with the reason. Deleted rows are kept '
    + 'for 30 days. delete and deleteWhere use the delete runner; every other mode uses the write runner.',
    {
      table,
      mode: RowMode,
      rows: z.array(z.unknown()).optional(),
      on: z.string().optional(),
      ids: z.array(z.string()).optional(),
      where: loose,
      search: z.string().optional().describe('With updateWhere or deleteWhere: also keep only rows where any text '
        + 'column contains this, whatever the capitals.'),
      set: z.record(z.unknown()).optional(),
      expectedCount: z.number().int().optional(),
      idempotencyKey: z.string().optional(),
    }, rowWriteEffect),
  tableTool('nessie_table_import', 'Import into a table', 'table_import', 'write',
    'Import a CSV or Excel file into a table: a document you can read ({"pageId"}), an upload ({"attachmentId"}), '
    + 'or a file sent inline ({"filename", "contentBase64"}, at most 10 MiB). First call with only the source '
    + 'to get the proposed columns and types; then call again with "start": true, a new table\'s "name" or the '
    + '"intoTable" to add to, and any corrected "columns". Calling with the "importId" reports progress and any '
    + 'skipped rows.',
    {
      source: z.union([TableImportFileRequestSchema, inlineTableFileSchema]).optional(),
      importId: z.string().uuid().optional(),
      start: z.boolean().optional(),
      firstRowIsHeadings: z.boolean().optional().describe(TABLE_IMPORT_FIRST_ROW_DESCRIPTION),
      name: z.string().optional(),
      intoTable: z.string().optional(),
      columns: z.array(TableImportMappingEntrySchema).optional(),
    }),
  tableTool('nessie_table_export', 'Export a table', 'table_export', 'read',
    'Write a whole table, or every row a query matches, to a CSV or Excel file, without the page limit. The '
    + 'answer gives the file\'s attachment id and a download address.',
    { table, query: TableQuerySchema.optional(), format: z.enum(['csv', 'xlsx']) }),
  tableTool('nessie_table_view_save', 'Save a table view', 'table_view_save', 'write',
    'Save a query as a named view of its table, so people open the same rows you did. Pass "viewId" to '
    + 'replace one.',
    TableViewSaveToolInputSchema.shape),
]
