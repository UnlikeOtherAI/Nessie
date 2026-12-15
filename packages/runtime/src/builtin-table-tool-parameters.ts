import {
  TABLE_COLUMN_KINDS, TABLE_FIXED_LIMITS, TABLE_IMPORT_FIRST_ROW_DESCRIPTION, TABLE_QUERY_LIMITS, TABLE_TEXT_FORMATS,
} from '@nessie/schemas'

// The JSON Schema the model is offered for each `table_*` tool, written to
// match the shared zod shapes in `@nessie/schemas` (`team-data/tools.ts`),
// which parse every call on both surfaces. A predicate is recursive, which
// zod-to-json-schema cannot express, so its shape is described here once.
// docs/plans/2026-11-17-team-databases/data-and-queries.md

const key = { type: 'string', pattern: '^[a-z][a-z0-9_]{0,62}$' } as const

export const tableParameter = { ...key, description: 'The table\'s key, from table_list.' } as const

const cell = {
  description: 'A cell value: text, a number, true or false, or null for an empty cell. A decimal may be a '
    + 'string such as "12.50"; a date is "YYYY-MM-DD"; a date and time is UTC, "2026-11-17T09:30:00Z"; a choice '
    + 'is its code.',
  anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'null' }],
} as const

const values = {
  type: 'object',
  description: 'The columns to set, by column key, and nothing else.',
  additionalProperties: cell,
} as const

/** One predicate node: a condition on a field, or and/or/not over others. */
export const predicateParameter = {
  type: 'object',
  description: 'A filter. A condition: {"kind":"predicate","field":<a column key, or id, created_at, updated_at, '
    + 'created_by, updated_by>,"op":<op>, ...}. Ops: eq, ne, lt, lte, gt, gte with "value"; in, notIn with '
    + '"values"; isNull, isNotNull; contains, startsWith with a text "value"; inLast with "amount" and "unit" '
    + '(day, week, month); inCurrent, inPrevious with "unit"; inTable, notInTable with "table" (another table\'s '
    + 'key) and "column". Text conditions take "caseInsensitive": true. Combine with {"kind":"and"|"or",'
    + '"items":[...]} or negate with {"kind":"not","item":{...}}.',
  properties: {
    kind: { type: 'string', enum: ['predicate', 'and', 'or', 'not'] },
    field: { type: 'string' },
    op: { type: 'string', enum: ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'in', 'notIn', 'isNull', 'isNotNull',
      'contains', 'startsWith', 'inLast', 'inCurrent', 'inPrevious', 'inTable', 'notInTable'] },
    value: cell,
    values: { type: 'array', items: cell, maxItems: TABLE_QUERY_LIMITS.maxInValues },
    caseInsensitive: { type: 'boolean' },
    amount: { type: 'integer', minimum: 1 },
    unit: { type: 'string', enum: ['day', 'week', 'month'] },
    table: key,
    column: { type: 'string' },
    items: { type: 'array', items: { type: 'object' } },
    item: { type: 'object' },
  },
  required: ['kind'],
} as const

const order = {
  type: 'array',
  items: {
    type: 'object',
    properties: { by: { type: 'string' }, dir: { type: 'string', enum: ['asc', 'desc'] } },
    required: ['by', 'dir'],
  },
} as const

/** The query document, both modes. */
export const queryParameter = {
  type: 'object',
  description: 'One query on one table. Records: {"version":"0","mode":"records","from":<table key>,'
    + '"select"?:[column keys],"where"?:<filter>,"search"?:<text>,"order"?:[{"by","dir"}],"take":<1-'
    + `${TABLE_FIXED_LIMITS.agentMaxRows}>,"cursor"?:<from the previous page>}. Aggregate: {"version":"0",`
    + '"mode":"aggregate","from":<table key>,"where"?,"search"?,"dimensions":[{"kind":"field","field"} or '
    + '{"kind":"timeBucket","field","grain":"day"|"week"|"month"|"year","id"}],"metrics":[{"id","op":"count"} or '
    + '{"id","op":"countDistinct"|"sum"|"avg"|"min"|"max","field"}, each with an optional "where"],'
    + '"having"?:<filter whose conditions name "metric" instead of "field">,"order"?,"take"}.',
  properties: {
    version: { type: 'string', enum: ['0'] },
    mode: { type: 'string', enum: ['records', 'aggregate'] },
    from: key,
    select: { type: 'array', items: { type: 'string' }, maxItems: TABLE_QUERY_LIMITS.maxSelect },
    where: predicateParameter,
    search: { type: 'string', maxLength: TABLE_QUERY_LIMITS.maxSearchLength },
    order,
    take: { type: 'integer', minimum: 1, maximum: TABLE_QUERY_LIMITS.maxTake },
    cursor: { type: 'string' },
    dimensions: { type: 'array', items: { type: 'object' }, maxItems: TABLE_QUERY_LIMITS.maxDimensions },
    metrics: { type: 'array', items: { type: 'object' }, maxItems: TABLE_QUERY_LIMITS.maxMetrics },
    having: predicateParameter,
  },
  required: ['version', 'mode', 'from', 'take'],
} as const

const columnOptions = {
  type: 'object',
  description: 'text: {"format": one of ' + TABLE_TEXT_FORMATS.join(', ') + '}. decimal: {"scale"?: 0-10, '
    + '"unit"?}. integer: {"unit"?}. enum: {"choices": [{"code", "label"}]}, the code made from the label in '
    + 'lowercase letters, digits and underscores. Other kinds: {}.',
} as const

/** A new column. */
export const columnDefinitionParameter = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    kind: { type: 'string', enum: [...TABLE_COLUMN_KINDS] },
    description: { type: 'string', description: 'What the column holds.' },
    options: columnOptions,
    required: { type: 'boolean' },
    unique: { type: 'boolean' },
    default: { ...cell, description: 'Fills existing rows; needed for a required column on a table with rows.' },
  },
  required: ['name', 'kind'],
} as const

export const rowsParameters = {
  table: tableParameter,
  mode: { type: 'string', enum: ['insert', 'update', 'upsert', 'delete', 'restore', 'updateWhere', 'deleteWhere'] },
  rows: {
    type: 'array',
    maxItems: TABLE_FIXED_LIMITS.maxRowsPerWrite,
    description: 'insert: [{"id"?, "values"}]. update: [{"id", "values", "ifVersion"?}]. upsert: [{"values"}].',
    items: {
      type: 'object',
      properties: { id: { type: 'string' }, values, ifVersion: { type: 'integer', minimum: 1 } },
    },
  },
  on: { type: 'string', description: 'upsert: the unique column whose value finds the row.' },
  ids: { type: 'array', items: { type: 'string' }, maxItems: TABLE_FIXED_LIMITS.maxRowsPerWrite,
    description: 'delete, restore: the rows\' ids.' },
  where: predicateParameter,
  search: { type: 'string', maxLength: TABLE_QUERY_LIMITS.maxSearchLength,
    description: 'With updateWhere or deleteWhere: also keep only rows where any text column contains this, '
      + 'whatever the capitals.' },
  set: { ...values, description: 'updateWhere: the columns to set on every matching row.' },
  expectedCount: { type: 'integer', minimum: 0, maximum: TABLE_FIXED_LIMITS.maxRowsPerFilterWrite,
    description: 'updateWhere, deleteWhere: the number of rows you counted with table_query, with the '
      + 'same "where" and "search".' },
  idempotencyKey: { type: 'string', maxLength: 200 },
} as const

/** `table_import`: the source, then a start with the reviewed columns, then progress by the import's id. */
export const importParameters = {
  source: {
    type: 'object',
    description: 'The file: {"attachmentId"} for a file attached in this conversation, or {"pageId"} for a '
      + 'spreadsheet, CSV or Excel document. "sheet" picks a workbook\'s sheet.',
    properties: { attachmentId: { type: 'string' }, pageId: { type: 'string' }, sheet: { type: 'string' } },
  },
  importId: { type: 'string', description: 'An import this call reports on.' },
  start: { type: 'boolean', description: 'Start the import, with the source, after checking the proposal.' },
  firstRowIsHeadings: { type: 'boolean', description: TABLE_IMPORT_FIRST_ROW_DESCRIPTION },
  name: { type: 'string', description: 'The new table\'s name.' },
  intoTable: { ...key, description: 'Add the rows to this table instead, by its key.' },
  columns: {
    type: 'array',
    maxItems: 1_000,
    description: 'The proposal\'s columns, corrected. Each names the file column ("source", its index, and '
      + '"heading") and either "into", an existing column\'s key, or "column", a new column.',
    items: {
      type: 'object',
      properties: {
        source: { type: 'integer', minimum: 0 },
        heading: { type: 'string' },
        into: { type: 'string' },
        column: columnDefinitionParameter,
      },
      required: ['source', 'heading'],
    },
  },
} as const
