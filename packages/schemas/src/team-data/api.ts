import { z } from 'zod'

import {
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
  TableRefusalSchema,
  TeamDatabaseFailureCodeSchema,
  TeamDatabaseStateSchema,
} from './limits.js'
import { TablePredicateSchema, TableQuerySchema, TableResultColumnSchema } from './query.js'
import { TableRowSchema } from './rows.js'

// The shapes `/api/tables` answers with, shared by the admin and the tools.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

const InstantSchema = z.string().datetime({ offset: true })

/** Who did something: `user:<id>`, `agent:<id>` or `system`, with the name resolved when read. */
export const TableActorDisplaySchema = z.object({
  actor: z.string().min(1).max(200),
  kind: z.enum(['user', 'agent', 'system']),
  id: z.string().min(1).max(200).nullable(),
  name: z.string().max(200).nullable(),
}).strict()
export type TableActorDisplay = z.infer<typeof TableActorDisplaySchema>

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
  /** A change by filter keeps its filter. */
  where: TablePredicateSchema.optional(),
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

/** Where an import reads from: an upload, or a document already in Documents. */
export const TableImportSourceRequestSchema = z.union([
  z.object({ attachmentId: z.string().uuid(), sheet: z.string().min(1).max(200).optional() }).strict(),
  z.object({ pageId: z.string().uuid(), sheet: z.string().min(1).max(200).optional() }).strict(),
])
export type TableImportSourceRequest = z.infer<typeof TableImportSourceRequestSchema>

/** Why a type was suggested, in a sentence the interface translates ("Every value is a number."). */
export const TABLE_IMPORT_TYPE_REASONS = [
  'every_value_decimal', 'every_value_integer', 'every_value_date', 'every_value_instant',
  'every_value_boolean', 'few_repeating_values', 'every_value_email', 'every_value_url', 'text',
] as const

/** One source column: what stage proposed, and what the person chose. */
export const TableImportColumnSchema = z.object({
  index: z.number().int().nonnegative(),
  sourceName: z.string().max(1_000),
  include: z.boolean(),
  name: z.string().trim().min(1).max(200),
  key: TableKeySchema,
  kind: TableColumnKindSchema,
  options: TableAnyColumnOptionsSchema,
  reason: z.enum(TABLE_IMPORT_TYPE_REASONS),
  samples: z.array(z.string().max(500)).max(3),
  /** When adding to an existing table: the column it fills, or null for a new one. */
  intoColumnId: z.string().uuid().nullable(),
}).strict()
export type TableImportColumn = z.infer<typeof TableImportColumnSchema>

export const TABLE_IMPORT_STATES = ['staged', 'queued', 'running', 'done', 'failed'] as const

export const TableImportSkippedRowSchema = z.object({
  row: z.number().int().positive(),
  column: z.string().max(200).nullable(),
  value: z.string().max(500).nullable(),
  reason: TableRefusalSchema,
}).strict()
export type TableImportSkippedRow = z.infer<typeof TableImportSkippedRowSchema>

/** `POST /api/tables/imports` and `GET /api/tables/imports/:importId`: the proposal, then progress. */
export const TableImportSchema = z.object({
  id: z.string().uuid(),
  state: z.enum(TABLE_IMPORT_STATES),
  source: z.object({
    kind: z.enum(['attachment', 'page']),
    id: z.string().uuid(),
    name: z.string().max(500),
    /** Every sheet of a workbook, and the one being read. */
    sheets: z.array(z.string().max(200)).max(200),
    sheet: z.string().max(200).nullable(),
  }).strict(),
  headerRow: z.boolean(),
  columns: z.array(TableImportColumnSchema),
  rowsTotal: z.number().int().nonnegative().nullable(),
  rowsDone: z.number().int().nonnegative(),
  rowsSkipped: z.number().int().nonnegative(),
  skipped: z.array(TableImportSkippedRowSchema).max(TABLE_FIXED_LIMITS.importMaxSkippedRecorded),
  /** The table it fills, once started. */
  tableId: z.string().uuid().nullable(),
  failure: TableRefusalSchema.nullable(),
}).strict()
export type TableImport = z.infer<typeof TableImportSchema>

/** Start an import with the reviewed mapping: a new table's name, or an existing table to add to. */
export const TableImportStartRequestSchema = z.object({
  headerRow: z.boolean().optional(),
  columns: z.array(TableImportColumnSchema.pick({
    index: true, include: true, name: true, key: true, kind: true, options: true, intoColumnId: true,
  }).strict()).min(1).max(1_000),
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2_000).optional(),
  projectId: z.string().uuid().nullable().optional(),
  intoTableId: z.string().uuid().optional(),
}).strict().refine((start) => (start.name === undefined) !== (start.intoTableId === undefined), {
  message: 'Name a new table, or the table to add the rows to, not both.',
})
export type TableImportStartRequest = z.infer<typeof TableImportStartRequestSchema>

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
