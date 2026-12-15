import { z } from 'zod'

import { TABLE_FIXED_LIMITS, TableCellValueSchema } from './limits.js'

// Tables and their typed columns.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Tables and columns"

/** A table's or a column's key: what agents and queries name it by. */
export const TABLE_KEY_PATTERN = /^[a-z][a-z0-9_]{0,62}$/
export const TableKeySchema = z.string().regex(TABLE_KEY_PATTERN)
export type TableKey = z.infer<typeof TableKeySchema>

/**
 * Readable fields of every row, never usable as a column key. `id` is the
 * row's id; the four others are when and by whom it was made and last changed.
 */
export const TABLE_RESERVED_KEYS = ['id', 'created_at', 'updated_at', 'created_by', 'updated_by'] as const
export type TableReservedKey = (typeof TABLE_RESERVED_KEYS)[number]
const RESERVED = new Set<string>(TABLE_RESERVED_KEYS)
export const isTableReservedKey = (key: string): key is TableReservedKey => RESERVED.has(key)

/** A column key a person or agent may choose: the key grammar, minus the reserved keys. */
export const TableColumnKeySchema = TableKeySchema.refine((key) => !isTableReservedKey(key), {
  message: 'This key is reserved for every row: id, created_at, updated_at, created_by, updated_by.',
})

export const TABLE_COLUMN_KINDS = ['text', 'integer', 'decimal', 'boolean', 'date', 'instant', 'enum'] as const
export const TableColumnKindSchema = z.enum(TABLE_COLUMN_KINDS)
export type TableColumnKind = z.infer<typeof TableColumnKindSchema>

/** How a text column is shown and edited; `email` and `url` are also checked for shape on write. */
export const TABLE_TEXT_FORMATS = ['plain', 'multiline', 'email', 'url', 'phone'] as const
export const TableTextFormatSchema = z.enum(TABLE_TEXT_FORMATS)
export type TableTextFormat = z.infer<typeof TableTextFormatSchema>

const UnitSchema = z.string().trim().min(1).max(40)

/** A choice's code is made from its label when the choice is created and never changes. */
export const TABLE_CHOICE_CODE_PATTERN = /^[a-z0-9][a-z0-9_]{0,62}$/
export const TableChoiceSchema = z.object({
  code: z.string().regex(TABLE_CHOICE_CODE_PATTERN),
  label: z.string().trim().min(1).max(200),
}).strict()
export type TableChoice = z.infer<typeof TableChoiceSchema>

export const TableTextOptionsSchema = z.object({ format: TableTextFormatSchema.default('plain') }).strict()
/** A stored text column always names its format. */
export const TableStoredTextOptionsSchema = z.object({ format: TableTextFormatSchema }).strict()
export const TableDecimalOptionsSchema = z.object({
  scale: z.number().int().min(0).max(10).optional(),
  unit: UnitSchema.optional(),
}).strict()
export const TableIntegerOptionsSchema = z.object({ unit: UnitSchema.optional() }).strict()
export const TableEmptyOptionsSchema = z.object({}).strict()
export const TableEnumOptionsSchema = z.object({
  choices: z.array(TableChoiceSchema).min(1).max(TABLE_FIXED_LIMITS.maxChoices)
    .refine((choices) => new Set(choices.map((choice) => choice.code)).size === choices.length, {
      message: 'Each choice needs its own code.',
    }),
}).strict()

/** The options each kind takes. */
export const TABLE_COLUMN_OPTIONS_SCHEMAS = {
  text: TableTextOptionsSchema,
  integer: TableIntegerOptionsSchema,
  decimal: TableDecimalOptionsSchema,
  boolean: TableEmptyOptionsSchema,
  date: TableEmptyOptionsSchema,
  instant: TableEmptyOptionsSchema,
  enum: TableEnumOptionsSchema,
} as const satisfies Record<TableColumnKind, z.ZodTypeAny>

/** A column's kind and its options, as one value: the options always suit the kind. */
export const TableColumnTypeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), options: TableTextOptionsSchema.default({}) }).strict(),
  z.object({ kind: z.literal('integer'), options: TableIntegerOptionsSchema.default({}) }).strict(),
  z.object({ kind: z.literal('decimal'), options: TableDecimalOptionsSchema.default({}) }).strict(),
  z.object({ kind: z.literal('boolean'), options: TableEmptyOptionsSchema.default({}) }).strict(),
  z.object({ kind: z.literal('date'), options: TableEmptyOptionsSchema.default({}) }).strict(),
  z.object({ kind: z.literal('instant'), options: TableEmptyOptionsSchema.default({}) }).strict(),
  z.object({ kind: z.literal('enum'), options: TableEnumOptionsSchema }).strict(),
])
export type TableColumnType = z.infer<typeof TableColumnTypeSchema>
export type TableColumnOptions = TableColumnType['options']

const NameSchema = z.string().trim().min(1).max(200)
const DescriptionSchema = z.string().max(2_000)
const ActorSchema = z.string().min(1).max(200)
const InstantSchema = z.string().datetime({ offset: true })

/** Options of any kind, tried with the empty shape first so `{}` never gains a text format. */
export const TableAnyColumnOptionsSchema = z.union([
  TableEmptyOptionsSchema, TableEnumOptionsSchema, TableStoredTextOptionsSchema,
  TableDecimalOptionsSchema, TableIntegerOptionsSchema,
])

const servedColumnBase = {
  id: z.string().uuid(),
  key: TableKeySchema,
  name: NameSchema,
  description: DescriptionSchema,
  required: z.boolean(),
  unique: z.boolean(),
  position: z.number().finite(),
  createdAt: InstantSchema,
  createdBy: ActorSchema,
  removedAt: InstantSchema.nullable(),
  removedBy: ActorSchema.nullable(),
}

/** A live or removed column, as served. `position` orders the columns; the options always suit the kind. */
export const TableColumnSchema = z.discriminatedUnion('kind', [
  z.object({ ...servedColumnBase, kind: z.literal('text'), options: TableStoredTextOptionsSchema }).strict(),
  z.object({ ...servedColumnBase, kind: z.literal('integer'), options: TableIntegerOptionsSchema }).strict(),
  z.object({ ...servedColumnBase, kind: z.literal('decimal'), options: TableDecimalOptionsSchema }).strict(),
  z.object({ ...servedColumnBase, kind: z.literal('boolean'), options: TableEmptyOptionsSchema }).strict(),
  z.object({ ...servedColumnBase, kind: z.literal('date'), options: TableEmptyOptionsSchema }).strict(),
  z.object({ ...servedColumnBase, kind: z.literal('instant'), options: TableEmptyOptionsSchema }).strict(),
  z.object({ ...servedColumnBase, kind: z.literal('enum'), options: TableEnumOptionsSchema }).strict(),
])
export type TableColumn = z.infer<typeof TableColumnSchema>

const columnDefinitionBase = {
  name: NameSchema,
  /** Made from the name when absent. */
  key: TableColumnKeySchema.optional(),
  description: DescriptionSchema.optional(),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
  /** Fills existing rows; required when a `required` column is added to a table with rows. */
  default: TableCellValueSchema.optional(),
}

/** A new column: a name, a type and what it holds. */
export const TableColumnDefinitionSchema = z.discriminatedUnion('kind', [
  z.object({ ...columnDefinitionBase, kind: z.literal('text'), options: TableTextOptionsSchema.optional() }).strict(),
  z.object({ ...columnDefinitionBase, kind: z.literal('integer'),
    options: TableIntegerOptionsSchema.optional() }).strict(),
  z.object({ ...columnDefinitionBase, kind: z.literal('decimal'),
    options: TableDecimalOptionsSchema.optional() }).strict(),
  z.object({ ...columnDefinitionBase, kind: z.literal('boolean'), options: TableEmptyOptionsSchema.optional() }).strict(),
  z.object({ ...columnDefinitionBase, kind: z.literal('date'), options: TableEmptyOptionsSchema.optional() }).strict(),
  z.object({ ...columnDefinitionBase, kind: z.literal('instant'), options: TableEmptyOptionsSchema.optional() }).strict(),
  z.object({ ...columnDefinitionBase, kind: z.literal('enum'), options: TableEnumOptionsSchema }).strict(),
])
export type TableColumnDefinition = z.infer<typeof TableColumnDefinitionSchema>

/**
 * A change to one column. A type change names `kind` (and `options` for it);
 * when some values would not convert it is refused with a preview, and is
 * repeated with `emptyUnconvertible: true` to empty them.
 */
export const TableColumnUpdateSchema = z.object({
  name: NameSchema.optional(),
  key: TableColumnKeySchema.optional(),
  description: DescriptionSchema.optional(),
  kind: TableColumnKindSchema.optional(),
  /** Checked against the column's kind after the change (`TABLE_COLUMN_OPTIONS_SCHEMAS`). */
  options: TableAnyColumnOptionsSchema.optional(),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
  emptyUnconvertible: z.boolean().optional(),
}).strict()
export type TableColumnUpdate = z.infer<typeof TableColumnUpdateSchema>

/** The whole new order of a table's live columns. */
export const TableColumnOrderSchema = z.object({
  columnIds: z.array(z.string().uuid()).min(1).max(1_000),
}).strict()
export type TableColumnOrder = z.infer<typeof TableColumnOrderSchema>

/** A type change that would empty values answers how many, with up to 20 examples and the ids of up to 100 rows. */
export const TableTypeChangePreviewSchema = z.object({
  columnId: z.string().uuid(),
  toKind: TableColumnKindSchema,
  rowsChecked: z.number().int().nonnegative(),
  unconvertible: z.number().int().nonnegative(),
  examples: z.array(TableCellValueSchema).max(TABLE_FIXED_LIMITS.maxExamples),
  rowIds: z.array(z.string().min(1).max(200)).max(TABLE_FIXED_LIMITS.maxExampleRowIds),
}).strict()
export type TableTypeChangePreview = z.infer<typeof TableTypeChangePreviewSchema>

/** `POST …/columns/:columnId/type-preview`: the type a person is about to pick, asked before saving. */
export const TableTypeChangePreviewRequestSchema = z.object({
  kind: TableColumnKindSchema,
  options: TableAnyColumnOptionsSchema.optional(),
}).strict()
export type TableTypeChangePreviewRequest = z.infer<typeof TableTypeChangePreviewRequestSchema>

/** A table, without its columns. `projectId` null means the whole team's. */
export const TableSummarySchema = z.object({
  id: z.string().uuid(),
  key: TableKeySchema,
  name: NameSchema,
  description: DescriptionSchema,
  projectId: z.string().uuid().nullable(),
  rowCount: z.number().int().nonnegative(),
  columnCount: z.number().int().nonnegative(),
  schemaVersion: z.number().int().positive(),
  createdAt: InstantSchema,
  createdBy: ActorSchema,
  updatedAt: InstantSchema,
  updatedBy: ActorSchema,
  deletedAt: InstantSchema.nullable(),
  deletedBy: ActorSchema.nullable(),
}).strict()
export type TableSummary = z.infer<typeof TableSummarySchema>

/** Create a table. The database is created first when the team has none. */
export const TableCreateRequestSchema = z.object({
  name: NameSchema,
  /** Made from the name when absent. */
  key: TableKeySchema.optional(),
  /** What one row is: what an agent reads first. */
  description: DescriptionSchema.optional(),
  projectId: z.string().uuid().nullable().optional(),
  columns: z.array(TableColumnDefinitionSchema).max(300).optional(),
}).strict()
export type TableCreateRequest = z.infer<typeof TableCreateRequestSchema>

/** Rename, describe, or change who can see a table (`projectId: null` is the whole team). */
export const TableUpdateRequestSchema = z.object({
  name: NameSchema.optional(),
  key: TableKeySchema.optional(),
  description: DescriptionSchema.optional(),
  projectId: z.string().uuid().nullable().optional(),
}).strict()
export type TableUpdateRequest = z.infer<typeof TableUpdateRequestSchema>
