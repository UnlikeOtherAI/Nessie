import { z } from 'zod'

import {
  TableColumnDefinitionSchema,
  TableColumnKeySchema,
  TableColumnKindSchema,
  TableColumnSchema,
  TableAnyColumnOptionsSchema,
  TableKeySchema,
  TableSummarySchema,
} from './columns.js'
import {
  TABLE_FIXED_LIMITS,
  TableCellValueSchema,
  TableLimitsSchema,
  TableRefusalCodeSchema,
  TableRefusalSchema,
  TeamDatabaseFailureCodeSchema,
  TeamDatabaseStateSchema,
} from './limits.js'
import { TablePredicateSchema, TableQuerySchema, TableResultColumnSchema } from './query.js'
import { TableActorDisplaySchema, TableRowSchema } from './rows.js'

// The shapes `/api/tables` answers with, shared by the admin and the tools.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

const InstantSchema = z.string().datetime({ offset: true })

/** Who can see a table: the whole team (`null`), or one project, named for the viewer. */
export const TableProjectRefSchema = z.object({
  id: z.string().uuid(),
  name: z.string().max(200).nullable(),
}).strict()
export type TableProjectRef = z.infer<typeof TableProjectRefSchema>

/** A table as the list and the detail serve it. */
export const TableListItemSchema = TableSummarySchema.extend({
  project: TableProjectRefSchema.nullable(),
  updatedByDisplay: TableActorDisplaySchema,
  deletedByDisplay: TableActorDisplaySchema.nullable(),
}).strict()
export type TableListItem = z.infer<typeof TableListItemSchema>

/** `GET /api/tables`. Listing never creates a database. */
export const TableListResponseSchema = z.object({
  database: TeamDatabaseStateSchema,
  /** Shown to organisation owners and admins only. */
  failureCode: TeamDatabaseFailureCodeSchema.optional(),
  tables: z.array(TableListItemSchema),
  limits: TableLimitsSchema,
}).strict()
export type TableListResponse = z.infer<typeof TableListResponseSchema>

/** What the viewer may do with this table. Reading and editing are one permission. */
export const TableAccessSchema = z.object({
  canEdit: z.boolean(),
  /** Make a project's table the whole team's: a person who may modify that project, never an agent. */
  canWidenToTeam: z.boolean(),
}).strict()
export type TableAccess = z.infer<typeof TableAccessSchema>

/** How a view lays the grid out: hidden columns, widths and the footer's summaries, by column key. */
export const TABLE_FOOTER_SUMMARIES = ['none', 'filled', 'empty', 'unique', 'sum', 'avg', 'min', 'max'] as const
export const TableFooterSummarySchema = z.enum(TABLE_FOOTER_SUMMARIES)
export type TableFooterSummary = z.infer<typeof TableFooterSummarySchema>

export const TableViewLayoutSchema = z.object({
  hiddenColumns: z.array(TableKeySchema).max(1_000).default([]),
  widths: z.record(TableKeySchema, z.number().int().min(40).max(2_000)).default({}),
  footer: z.record(TableKeySchema, TableFooterSummarySchema).default({}),
}).strict()
export type TableViewLayout = z.infer<typeof TableViewLayoutSchema>

/**
 * A part of a saved view that named a column or table since removed: the JSON
 * pointer it was at in the stored query, and the reference it held. A view
 * is served without it, and says so here, so the interface can tell the
 * person the view changed.
 */
export const TableViewDroppedPartSchema = z.object({
  path: z.string().max(1_000),
  ref: z.string().max(200),
}).strict()
export type TableViewDroppedPart = z.infer<typeof TableViewDroppedPartSchema>

/** A saved view: a named query on one table, served with columns by key. */
export const TableViewSchema = z.object({
  id: z.string().uuid(),
  tableId: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  query: TableQuerySchema,
  layout: TableViewLayoutSchema,
  position: z.number().finite(),
  createdAt: InstantSchema,
  createdBy: z.string().min(1).max(200),
  updatedAt: InstantSchema,
  updatedBy: z.string().min(1).max(200),
  /** Every route that serves a view sends it, empty when nothing was dropped. */
  dropped: z.array(TableViewDroppedPartSchema).max(400).optional(),
}).strict()
export type TableView = z.infer<typeof TableViewSchema>

export const TableViewSaveRequestSchema = z.object({
  name: z.string().trim().min(1).max(200),
  query: TableQuerySchema,
  layout: TableViewLayoutSchema.optional(),
}).strict()
export type TableViewSaveRequest = z.infer<typeof TableViewSaveRequestSchema>

export const TableViewUpdateRequestSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  query: TableQuerySchema.optional(),
  layout: TableViewLayoutSchema.optional(),
  position: z.number().finite().optional(),
}).strict()
export type TableViewUpdateRequest = z.infer<typeof TableViewUpdateRequestSchema>

/** `GET /api/tables/:tableId`: the table, its live columns, its views, the viewer's access, the limits. */
export const TableDetailResponseSchema = z.object({
  table: TableListItemSchema,
  columns: z.array(TableColumnSchema),
  views: z.array(TableViewSchema),
  access: TableAccessSchema,
  limits: TableLimitsSchema,
}).strict()
export type TableDetailResponse = z.infer<typeof TableDetailResponseSchema>

/** A records page: `total` rows matched, `cursor` when more remain, `anchor` the instant relative time read. */
export const TableRecordsResultSchema = z.object({
  mode: z.literal('records'),
  rows: z.array(TableRowSchema),
  total: z.number().int().nonnegative(),
  cursor: z.string().min(1).max(4_096).optional(),
  anchor: InstantSchema,
  columns: z.array(TableResultColumnSchema),
}).strict()
export type TableRecordsResult = z.infer<typeof TableRecordsResultSchema>

/** An aggregate: one record per group, by dimension and metric id. */
export const TableAggregateResultSchema = z.object({
  mode: z.literal('aggregate'),
  groups: z.array(z.record(TableKeySchema, TableCellValueSchema)),
  /** The number of groups before `take`. */
  total: z.number().int().nonnegative(),
  truncated: z.boolean(),
  anchor: InstantSchema,
  columns: z.array(TableResultColumnSchema),
}).strict()
export type TableAggregateResult = z.infer<typeof TableAggregateResultSchema>

export const TableQueryResultSchema = z.discriminatedUnion('mode', [
  TableRecordsResultSchema,
  TableAggregateResultSchema,
])
export type TableQueryResult = z.infer<typeof TableQueryResultSchema>

/** What one history entry records. */
export const TABLE_CHANGE_KINDS = [
  'table.create', 'table.update', 'table.delete', 'table.restore',
  'column.add', 'column.update', 'column.remove', 'column.restore',
  'rows.insert', 'rows.update', 'rows.delete', 'rows.restore',
  'import',
] as const
export const TableChangeKindSchema = z.enum(TABLE_CHANGE_KINDS)
export type TableChangeKind = z.infer<typeof TableChangeKindSchema>

/** One changed cell, kept for a change of up to 20 rows. Columns by id, so a rename keeps it readable. */
export const TableCellChangeSchema = z.object({
  rowId: z.string().min(1).max(200),
  columnId: z.string().uuid(),
  before: TableCellValueSchema,
  after: TableCellValueSchema,
}).strict()
export type TableCellChange = z.infer<typeof TableCellChangeSchema>

/** `td.changes.detail`: what a person reads in the history drawer, and what a restore needs. */
export const TableChangeDetailSchema = z.object({
  cells: z.array(TableCellChangeSchema).max(TABLE_FIXED_LIMITS.historyCellDetailRows * 300).optional(),
  /** The rows a call named (at most 500); a change by filter keeps `where` instead. */
  rowIds: z.array(z.string().min(1).max(200)).max(TABLE_FIXED_LIMITS.maxRowsPerWrite).optional(),
  /** A change by filter keeps its filter, and the search it carried. */
  where: TablePredicateSchema.optional(),
  search: z.string().min(1).max(200).optional(),
  columnId: z.string().uuid().optional(),
  /** The fields a table or column update changed, with their before and after. */
  fields: z.record(z.string().max(64), z.object({ before: z.unknown(), after: z.unknown() }).strict()).optional(),
  importId: z.string().uuid().optional(),
}).strict()
export type TableChangeDetail = z.infer<typeof TableChangeDetailSchema>

export const TableHistoryEntrySchema = z.object({
  seq: z.number().int().positive(),
  at: InstantSchema,
  actor: TableActorDisplaySchema,
  runId: z.string().uuid().nullable(),
  tableId: z.string().uuid(),
  kind: TableChangeKindSchema,
  rowCount: z.number().int().nonnegative(),
  detail: TableChangeDetailSchema,
  /** Deleted rows or a removed column that can still be restored from this entry. */
  restorable: z.boolean(),
}).strict()
export type TableHistoryEntry = z.infer<typeof TableHistoryEntrySchema>

/** `GET /api/tables/:tableId/history`: newest first, by cursor. */
export const TableHistoryResponseSchema = z.object({
  entries: z.array(TableHistoryEntrySchema),
  cursor: z.string().min(1).max(200).optional(),
}).strict()
export type TableHistoryResponse = z.infer<typeof TableHistoryResponseSchema>

/** `GET /api/tables/bin`: deleted tables, and per live table its removed columns and deleted rows. */
export const TableBinResponseSchema = z.object({
  deletedTables: z.array(TableListItemSchema),
  tables: z.array(z.object({
    table: TableListItemSchema,
    removedColumns: z.array(TableColumnSchema),
    deletedRowCount: z.number().int().nonnegative(),
  }).strict()),
}).strict()
export type TableBinResponse = z.infer<typeof TableBinResponseSchema>

/** The file an import reads: an upload, or a document already in Documents. `sheet` picks a workbook's sheet. */
const importFile = { sheet: z.string().min(1).max(200).optional() }
export const TableImportFileRequestSchema = z.union([
  z.object({ attachmentId: z.string().uuid(), ...importFile }).strict(),
  z.object({ pageId: z.string().uuid(), ...importFile }).strict(),
])
export type TableImportFileRequest = z.infer<typeof TableImportFileRequestSchema>

/**
 * Whether the file's first row holds its column names. True when absent; when
 * false the first row is data and the columns are named by place.
 */
export const TableImportFirstRowIsHeadingsSchema = z.boolean()

/**
 * Where an import reads from and how: the file, and whether its first row is
 * the headings. `POST /api/tables/imports/preview` takes it as its body and
 * `POST /api/tables/imports` as its `source`.
 */
const firstRow = { firstRowIsHeadings: TableImportFirstRowIsHeadingsSchema.optional() }
export const TableImportSourceRequestSchema = z.union([
  z.object({ attachmentId: z.string().uuid(), ...importFile, ...firstRow }).strict(),
  z.object({ pageId: z.string().uuid(), ...importFile, ...firstRow }).strict(),
])
export type TableImportSourceRequest = z.infer<typeof TableImportSourceRequestSchema>

/** Why a type was suggested, in a sentence the interface translates ("Every value is a number."). */
export const TABLE_IMPORT_TYPE_REASONS = [
  'every_value_decimal', 'every_value_integer', 'every_value_date', 'every_value_instant',
  'every_value_boolean', 'few_repeating_values', 'every_value_email', 'every_value_url', 'text',
] as const
export const TableImportTypeReasonSchema = z.enum(TABLE_IMPORT_TYPE_REASONS)
export type TableImportTypeReason = z.infer<typeof TableImportTypeReasonSchema>

/** The files an import reads: delimited text, or an Excel workbook. */
export const TABLE_IMPORT_FORMATS = ['csv', 'tsv', 'xlsx'] as const
export const TableImportFormatSchema = z.enum(TABLE_IMPORT_FORMATS)
export type TableImportFormat = z.infer<typeof TableImportFormatSchema>

/** A file's column, by its place from 0 and the heading the file gives it. */
const ImportFileColumnSchema = {
  source: z.number().int().nonnegative().max(16_383),
  heading: z.string().max(1_000),
}

/** What the source is, as the person sees it. */
export const TableImportSourceSummarySchema = z.object({
  kind: z.enum(['attachment', 'page']),
  id: z.string().uuid(),
  name: z.string().max(500),
  format: TableImportFormatSchema,
}).strict()
export type TableImportSourceSummary = z.infer<typeof TableImportSourceSummarySchema>

/** One proposed column: a name, a key and a type, why that type, and three of its values. */
export const TableImportProposedColumnSchema = z.object({
  ...ImportFileColumnSchema,
  name: z.string().trim().min(1).max(200),
  key: TableKeySchema,
  kind: TableColumnKindSchema,
  options: TableAnyColumnOptionsSchema,
  reason: TableImportTypeReasonSchema,
  samples: z.array(z.string().max(500)).max(3),
}).strict()
export type TableImportProposedColumn = z.infer<typeof TableImportProposedColumnSchema>

/**
 * `POST /api/tables/imports/preview`: what the file holds and what the server
 * proposes. Nothing is stored and no database is created for it.
 */
export const TableImportProposalSchema = z.object({
  source: TableImportSourceSummarySchema,
  /** A workbook's sheets in order, and the one read; empty and null for a delimited file. */
  sheets: z.array(z.string().max(200)).max(200),
  sheet: z.string().max(200).nullable(),
  columns: z.array(TableImportProposedColumnSchema).max(1_000),
  /** Rows that hold anything: below the heading row, or every one when the first row is not the headings. */
  rowCount: z.number().int().nonnegative(),
  /** Whether the first row was read as the headings. */
  firstRowIsHeadings: z.boolean(),
}).strict()
export type TableImportProposal = z.infer<typeof TableImportProposalSchema>

/**
 * One file column the import reads: into an existing column of the table, by
 * key, or into a new column. `heading` is checked against the file again.
 */
export const TableImportMappingEntrySchema = z.union([
  z.object({ ...ImportFileColumnSchema, into: TableColumnKeySchema }).strict(),
  z.object({ ...ImportFileColumnSchema, column: TableColumnDefinitionSchema }).strict(),
])
export type TableImportMappingEntry = z.infer<typeof TableImportMappingEntrySchema>

/** `POST /api/tables/imports`: the source again, the reviewed mapping, and a new table or the table to add to. */
export const TableImportStartRequestSchema = z.object({
  source: TableImportSourceRequestSchema,
  mapping: z.array(TableImportMappingEntrySchema).min(1).max(1_000),
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2_000).optional(),
  projectId: z.string().uuid().nullable().optional(),
  /** The table to add the rows to, by key or id. */
  intoTable: z.union([z.string().uuid(), TableKeySchema]).optional(),
}).strict().refine((start) => (start.name === undefined) !== (start.intoTable === undefined), {
  message: 'Name a new table, or the table to add the rows to, not both.',
}).refine((start) => start.intoTable !== undefined || start.mapping.every((entry) => 'column' in entry), {
  message: 'A new table\'s columns are all new: give each a column, not "into".', path: ['mapping'],
}).refine((start) => start.intoTable === undefined || (start.description === undefined
  && start.projectId === undefined), {
  message: 'A description and a project are for a new table.',
})
export type TableImportStartRequest = z.infer<typeof TableImportStartRequestSchema>

export const TABLE_IMPORT_STATES = ['queued', 'running', 'done', 'failed'] as const
export const TableImportStateSchema = z.enum(TABLE_IMPORT_STATES)
export type TableImportState = z.infer<typeof TableImportStateSchema>

/** A row the import left out: its row in the file, the column, the value, and the rule it broke. */
export const TableImportSkippedRowSchema = z.object({
  row: z.number().int().positive(),
  column: z.string().max(200).nullable(),
  value: z.string().max(500).nullable(),
  reason: TableRefusalCodeSchema,
}).strict()
export type TableImportSkippedRow = z.infer<typeof TableImportSkippedRowSchema>

/** `POST /api/tables/imports` and `GET /api/tables/imports/:importId`: the import and its progress. */
export const TableImportSchema = z.object({
  id: z.string().uuid(),
  state: TableImportStateSchema,
  tableId: z.string().uuid(),
  source: TableImportSourceSummarySchema.extend({
    sheet: z.string().max(200).nullable(),
    firstRowIsHeadings: z.boolean(),
  }).strict(),
  rowsTotal: z.number().int().nonnegative(),
  rowsDone: z.number().int().nonnegative(),
  rowsSkipped: z.number().int().nonnegative(),
  /** The first 1,000 skipped rows; `rowsSkipped` counts them all. */
  skipped: z.array(TableImportSkippedRowSchema).max(TABLE_FIXED_LIMITS.importMaxSkippedRecorded),
  /** Why a failed import stopped. Rows it inserted before stay in the table. */
  failure: TableRefusalSchema.nullable(),
  createdAt: InstantSchema,
  updatedAt: InstantSchema,
}).strict()
export type TableImport = z.infer<typeof TableImportSchema>

/** The `team-data.import` job: the worker reads the source the import recorded and inserts its rows. */
export const TEAM_DATA_IMPORT_TOPIC = 'team-data.import'
/**
 * Who started an import, and so who its job reads and writes as: a person, or
 * an agent with its run. An agent's job holds an unattended run's reach: the
 * team's tables, and a project's tables when the run's room is in that project.
 */
export const TeamDataImportJobActorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), userId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('agent'), agentId: z.string().min(1), runId: z.string().uuid().nullable(),
    roomProjectId: z.string().uuid().nullable() }).strict(),
])
export type TeamDataImportJobActor = z.infer<typeof TeamDataImportJobActorSchema>

export const TeamDataImportJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  teamId: z.string().uuid(),
  importId: z.string().uuid(),
  actor: TeamDataImportJobActorSchema,
}).strict()
export type TeamDataImportJobPayload = z.infer<typeof TeamDataImportJobPayloadSchema>

/** `POST /api/tables/:tableId/export`: the whole table, or every row a query matches. */
export const TableExportRequestSchema = z.object({
  format: z.enum(['csv', 'xlsx']),
  query: TableQuerySchema.optional(),
}).strict()
export type TableExportRequest = z.infer<typeof TableExportRequestSchema>

/** `POST /api/tables/:tableId/query-draft`: plain language in; a query document out, never run. */
export const TableQueryDraftRequestSchema = z.object({
  text: z.string().trim().min(1).max(2_000),
}).strict()
export type TableQueryDraftRequest = z.infer<typeof TableQueryDraftRequestSchema>

export const TableQueryDraftResponseSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('drafted'), query: TableQuerySchema }).strict(),
  /** The model said the columns cannot answer it; `reason` is its sentence, in the person's language. */
  z.object({ state: z.literal('cannot'), reason: z.string().min(1).max(1_000) }).strict(),
  /** Two invalid answers: the person builds the query by hand. */
  z.object({ state: z.literal('unavailable') }).strict(),
])
export type TableQueryDraftResponse = z.infer<typeof TableQueryDraftResponseSchema>

/** The model's own answer, before the query is validated against the table. */
export const TableQueryDraftModelAnswerSchema = z.union([
  z.object({ query: z.unknown().refine((value) => value !== null && value !== undefined) }).passthrough(),
  z.object({ query: z.null(), reason: z.string().min(1).max(1_000) }).passthrough(),
])
export type TableQueryDraftModelAnswer = z.infer<typeof TableQueryDraftModelAnswerSchema>

/**
 * `table.changed` on the team scope, after a write commits. It carries no
 * content: an open grid refetches what it shows. A hint only — a lost one
 * costs a stale screen until the next focus.
 */
export const TABLE_CHANGED_EVENT = 'table.changed'
export const TableChangedPayloadSchema = z.object({
  tableId: z.string().uuid(),
  seq: z.number().int().positive(),
}).strict()
export type TableChangedPayload = z.infer<typeof TableChangedPayloadSchema>

/**
 * `metadata.tableRef` on a conversation message: a pointer the server writes,
 * rendered for the viewer now. `projectId` when the table is limited to a
 * project, so a viewer who may not read it is told which project it is for.
 */
export const TableCardRefSchema = z.object({
  tableId: z.string().uuid(),
  viewId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
}).strict()
export type TableCardRef = z.infer<typeof TableCardRefSchema>

/** The table card: a message whose metadata is only the pointer. Written by the server, never by a model. */
export const TableCardMessageMetadataSchema = z.object({ tableRef: TableCardRefSchema }).strict()
export type TableCardMessageMetadata = z.infer<typeof TableCardMessageMetadataSchema>

/** The pointer a message carries, or null when it carries none or a malformed one. */
export const readTableCardRef = (metadata: unknown): TableCardRef | null => {
  const parsed = TableCardRefSchema.safeParse((metadata as { tableRef?: unknown } | null | undefined)?.tableRef)
  return parsed.success ? parsed.data : null
}
