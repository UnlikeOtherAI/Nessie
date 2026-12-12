import type { BuiltinToolDefinition } from './builtin-tools-types.js'
import {
  columnDefinitionParameter, importParameters, queryParameter, rowsParameters, tableParameter,
} from './builtin-table-tool-parameters.js'

/**
 * The `table_*` tool surface: a team's tables, one row per thing and one typed
 * column per fact. The summaries and descriptions are the plan's, word for
 * word; the worker parses every call with the shared shapes in
 * `@nessie/schemas` and runs it through `@nessie/team-data/tools`, which the
 * `nessie_table_*` MCP mirrors run too.
 *
 * docs/plans/2026-11-17-team-databases/access-and-agents.md → "Agent tools"
 */

export const TABLE_LIST_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'table_list',
  category: 'tables',
  summary: 'List the team\'s tables.',
  label: 'Table List',
  description:
    'List the tables in this team\'s database: each table\'s key, name, description, number of rows and '
    + 'columns, and who can see it. Start here. A team that has never made a table has none, and that is not '
    + 'an error.',
  parameters: { type: 'object', properties: { projectId: { type: 'string', description: 'List only tables assigned to this project.' } } },
  safe: true,
}

export const TABLE_DESCRIBE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'table_describe',
  category: 'tables',
  summary: 'Describe one table: its columns, types and saved views.',
  label: 'Table Describe',
  description:
    'Describe one table without reading rows: every column\'s key, name, type, description and choices, the '
    + 'number of rows, the saved views and the limits. Call it before you query or write, so you use real '
    + 'column keys and the right value for each type.',
  parameters: { type: 'object', properties: { table: tableParameter }, required: ['table'] },
  safe: true,
}

export const TABLE_QUERY_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'table_query',
  category: 'tables',
  summary: 'Filter, sort, count and group a table\'s rows.',
  label: 'Table Query',
  description:
    'Run one query on one table. Use mode "records" to read rows and mode "aggregate" to count, add up, '
    + 'average, or find the least or most, grouped by one or more columns. Filter with "where" instead of '
    + 'reading everything: a count or a group-by answers in one call however large the table is.\n\n'
    + 'Text matching is exact. Add "caseInsensitive": true to match whatever the capitals. An empty cell '
    + 'matches only "isNull". To keep or drop rows that appear in another table, use "inTable" or "notInTable". '
    + 'To find rows by a word when you do not know the column, pass "search".\n\n'
    + 'You get at most 200 rows and 5,000 cells a call. Name the columns you need in "select". The answer '
    + 'gives "total", the number of rows that matched, and a "cursor" for the next page. For more than a few '
    + 'pages, use table_export.',
  parameters: { type: 'object', properties: { query: queryParameter }, required: ['query'] },
  safe: true,
}

export const TABLE_CREATE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'table_create',
  category: 'tables',
  summary: 'Create a table with typed columns.',
  label: 'Table Create',
  description:
    'Create a table in this team\'s database. Give it a name, one sentence saying what a row is, and its '
    + 'columns: for each a name, a type and what it holds. Types: text, integer, decimal, boolean, date, '
    + 'instant (a date and time), enum (a fixed list of choices). Everyone in the team can see and edit the '
    + 'table unless you name a project. If the team has no database yet, it is created now.\n\n'
    + 'Use a table for anything you will filter, count, update row by row or keep between runs. Use a '
    + 'spreadsheet for formulas and layout.',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      description: { type: 'string', description: 'One sentence saying what a row is.' },
      columns: { type: 'array', items: columnDefinitionParameter, maxItems: 300 },
      projectId: { type: 'string', description: 'Limit the table to the people who read this project.' },
    },
    required: ['name'],
  },
  safe: false,
}

export const TABLE_ALTER_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'table_alter',
  category: 'tables',
  summary: 'Change a table: add, rename or remove a column, rename or delete the table.',
  label: 'Table Alter',
  description:
    'Change a table\'s structure. One action a call: add_column, update_column (name, description, choices, '
    + 'or type), remove_column, restore_column, update_table (name or description), delete_table, '
    + 'restore_table.\n\n'
    + 'A type change converts every value. If some values would not convert, the call is refused with how '
    + 'many and some examples; repeat it with "emptyUnconvertible": true only if emptying them is what you '
    + 'mean. Removed columns and deleted tables are kept for 30 days and can be restored.',
  parameters: {
    type: 'object',
    properties: {
      table: tableParameter,
      action: { type: 'string', enum: ['add_column', 'update_column', 'remove_column', 'restore_column',
        'update_table', 'delete_table', 'restore_table'] },
      column: {
        description: 'add_column: the new column. Every other column action: the column\'s key (or, to '
          + 'restore it, the id the removal answered).',
        anyOf: [{ type: 'string' }, columnDefinitionParameter],
      },
      name: { type: 'string', description: 'update_column, update_table: the new name.' },
      key: { type: 'string', description: 'update_column: a new key for the column.' },
      description: { type: 'string', description: 'update_column, update_table: the new description.' },
      kind: { type: 'string', enum: [...columnDefinitionParameter.properties.kind.enum],
        description: 'update_column: the new type.' },
      options: { ...columnDefinitionParameter.properties.options,
        description: 'update_column: the options for the type, choices included.' },
      required: { type: 'boolean' },
      unique: { type: 'boolean' },
      emptyUnconvertible: { type: 'boolean' },
    },
    required: ['table', 'action'],
  },
  safe: false,
}

export const TABLE_ROWS_WRITE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'table_rows_write',
  category: 'tables',
  summary: 'Add, change or delete rows.',
  label: 'Table Rows Write',
  description:
    'Write rows in one table, up to 500 a call. Modes:\n'
    + '- insert: new rows.\n'
    + '- update: change named columns of rows you name by id. Other columns are left alone.\n'
    + '- upsert: insert, or update the row whose unique column "on" matches.\n'
    + '- delete, restore: by id. Deleted rows are kept for 30 days.\n'
    + '- updateWhere, deleteWhere: act on every row a filter matches. Count the rows with table_query first '
    + 'and pass that number as "expectedCount"; the call is refused if the count is different.\n\n'
    + 'Each row answers accepted or refused with the reason, so fix the refused ones and send only those '
    + 'again. Pass an "idempotencyKey" when you might repeat a call.',
  parameters: { type: 'object', properties: rowsParameters, required: ['table', 'mode'] },
  safe: false,
}

export const TABLE_IMPORT_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'table_import',
  category: 'tables',
  summary: 'Make a table from a CSV or Excel file, or add its rows to a table.',
  label: 'Table Import',
  description:
    'Import a file into a table: a file attached in this conversation, or a spreadsheet, CSV or Excel document '
    + 'you can read. First call with only the source to get the proposed columns and types. Check them, then '
    + 'call again with "start": true and any corrections. Large files import in the background; the answer '
    + 'gives an import id, and calling again with that id reports progress and any skipped rows.',
  parameters: { type: 'object', properties: importParameters },
  safe: false,
}

export const TABLE_EXPORT_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'table_export',
  category: 'tables',
  summary: 'Export a table or a query\'s result as CSV or Excel.',
  label: 'Table Export',
  description:
    'Write a whole table, or every row a query matches, to a CSV or Excel file and post it in this '
    + 'conversation or save it to Documents. Use it when a person needs the rows themselves, or when you need '
    + 'more than a few pages.',
  parameters: {
    type: 'object',
    properties: {
      table: tableParameter,
      query: { ...queryParameter, description: 'Only the rows this query matches, without the page limit. '
        + 'Omit it for the whole table.' },
      format: { type: 'string', enum: ['csv', 'xlsx'] },
      saveTo: {
        type: 'object',
        description: 'Save the file to Documents instead of posting it here: a space you may write, and '
          + 'optionally the page to file it under.',
        properties: { spaceId: { type: 'string' }, parentPageId: { type: 'string' } },
        required: ['spaceId'],
      },
    },
    required: ['table', 'format'],
  },
  // It reads the table and produces a file; posting or filing that file takes the run's own disclosure basis.
  safe: true,
}

export const TABLE_VIEW_SAVE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'table_view_save',
  category: 'tables',
  summary: 'Save a query as a named view of a table.',
  label: 'Table View Save',
  description:
    'Save a query as a view that people open from the table: the rows you filtered, sorted or summarised, '
    + 'under a name. Use it to hand a person the result of your work, so they see the same rows you did.',
  parameters: {
    type: 'object',
    properties: {
      table: tableParameter,
      name: { type: 'string' },
      query: queryParameter,
      viewId: { type: 'string', description: 'A view of this table to replace.' },
    },
    required: ['table', 'name', 'query'],
  },
  safe: false,
}

export const TABLE_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  TABLE_LIST_TOOL_DEFINITION,
  TABLE_DESCRIBE_TOOL_DEFINITION,
  TABLE_QUERY_TOOL_DEFINITION,
  TABLE_CREATE_TOOL_DEFINITION,
  TABLE_ALTER_TOOL_DEFINITION,
  TABLE_ROWS_WRITE_TOOL_DEFINITION,
  TABLE_IMPORT_TOOL_DEFINITION,
  TABLE_EXPORT_TOOL_DEFINITION,
  TABLE_VIEW_SAVE_TOOL_DEFINITION,
]
