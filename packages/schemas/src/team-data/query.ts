import { z } from 'zod'

import { TableKeySchema } from './columns.js'
import { TABLE_FIXED_LIMITS } from './limits.js'

// The query document: one closed shape a person builds by clicking, a model
// drafts, and an agent writes. Nothing here is SQL; the validator checks it
// against a table's live columns and the compiler binds every value.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "The query document"

/** Structural limits, checked before any SQL exists. */
export const TABLE_QUERY_LIMITS = {
  /** Predicate nodes across the whole document: `where`, every metric's `where`, and `having`. */
  maxPredicateNodes: 64,
  /**
   * Boolean nodes (`and`, `or`, `not`) nested below a root boolean node: a
   * root `and` may hold an `or` that holds an `and` of leaves, and no deeper.
   */
  maxBooleanDepthBelowRoot: 2,
  maxBooleanItems: 16,
  maxInValues: 100,
  /** The document as UTF-8 JSON. */
  maxDocumentBytes: 32 * 1024,
  maxTake: 1_000,
  maxDimensions: 8,
  maxMetrics: 16,
  maxSelect: 300,
  maxOrder: 8,
  maxInLastAmount: 3_660,
  /** `search`: one string looked for in every live text column. */
  maxSearchLength: 200,
} as const

/** A field is a column key or a reserved key; an output id names a dimension or a metric. */
export const TableFieldKeySchema = TableKeySchema
export const TableOutputIdSchema = TableKeySchema

/** A value compared with a cell. An empty cell is matched by `isNull`, never by a value. */
export const TableScalarSchema = z.union([
  z.string().max(TABLE_FIXED_LIMITS.maxCellTextBytes),
  z.number().finite(),
  z.boolean(),
])
export type TableScalar = z.infer<typeof TableScalarSchema>

export const TABLE_COMPARISON_OPS = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte'] as const
export const TABLE_SET_OPS = ['in', 'notIn'] as const
export const TABLE_NULL_OPS = ['isNull', 'isNotNull'] as const
export const TABLE_TEXT_OPS = ['contains', 'startsWith'] as const
export const TABLE_RELATIVE_TIME_OPS = ['inLast', 'inCurrent', 'inPrevious'] as const
export const TABLE_LOOKUP_OPS = ['inTable', 'notInTable'] as const
export const TABLE_TIME_UNITS = ['day', 'week', 'month'] as const

const FieldComparisonSchema = z.object({
  kind: z.literal('predicate'),
  field: TableFieldKeySchema,
  op: z.enum(TABLE_COMPARISON_OPS),
  value: TableScalarSchema,
  caseInsensitive: z.boolean().optional(),
}).strict()
const FieldSetSchema = z.object({
  kind: z.literal('predicate'),
  field: TableFieldKeySchema,
  op: z.enum(TABLE_SET_OPS),
  values: z.array(TableScalarSchema).min(1).max(TABLE_QUERY_LIMITS.maxInValues),
  caseInsensitive: z.boolean().optional(),
}).strict()
const FieldNullSchema = z.object({
  kind: z.literal('predicate'),
  field: TableFieldKeySchema,
  op: z.enum(TABLE_NULL_OPS),
}).strict()
const FieldTextSchema = z.object({
  kind: z.literal('predicate'),
  field: TableFieldKeySchema,
  op: z.enum(TABLE_TEXT_OPS),
  value: z.string().min(1).max(TABLE_FIXED_LIMITS.maxCellTextBytes),
  caseInsensitive: z.boolean().optional(),
}).strict()
const FieldInLastSchema = z.object({
  kind: z.literal('predicate'),
  field: TableFieldKeySchema,
  op: z.literal('inLast'),
  amount: z.number().int().positive().max(TABLE_QUERY_LIMITS.maxInLastAmount),
  unit: z.enum(TABLE_TIME_UNITS),
}).strict()
const FieldCalendarSchema = z.object({
  kind: z.literal('predicate'),
  field: TableFieldKeySchema,
  op: z.enum(['inCurrent', 'inPrevious']),
  unit: z.enum(TABLE_TIME_UNITS),
}).strict()
const FieldLookupSchema = z.object({
  kind: z.literal('predicate'),
  field: TableFieldKeySchema,
  op: z.enum(TABLE_LOOKUP_OPS),
  /** Another table in the same team that the caller may read. */
  table: TableKeySchema,
  /** A column of that table, of the same kind as `field`. */
  column: TableFieldKeySchema,
  caseInsensitive: z.boolean().optional(),
}).strict()

export type TableFieldPredicate =
  | z.infer<typeof FieldComparisonSchema>
  | z.infer<typeof FieldSetSchema>
  | z.infer<typeof FieldNullSchema>
  | z.infer<typeof FieldTextSchema>
  | z.infer<typeof FieldInLastSchema>
  | z.infer<typeof FieldCalendarSchema>
  | z.infer<typeof FieldLookupSchema>

export type TablePredicate =
  | TableFieldPredicate
  | { kind: 'and' | 'or'; items: TablePredicate[] }
  | { kind: 'not'; item: TablePredicate }

const MetricComparisonSchema = FieldComparisonSchema.omit({ field: true, caseInsensitive: true })
  .extend({ metric: TableOutputIdSchema }).strict()
const MetricSetSchema = FieldSetSchema.omit({ field: true, caseInsensitive: true })
  .extend({ metric: TableOutputIdSchema }).strict()
const MetricNullSchema = FieldNullSchema.omit({ field: true }).extend({ metric: TableOutputIdSchema }).strict()

export type TableHavingLeaf =
  | z.infer<typeof MetricComparisonSchema>
  | z.infer<typeof MetricSetSchema>
  | z.infer<typeof MetricNullSchema>

/** A predicate tree over an aggregate's metrics: its leaves name `metric` instead of `field`. */
export type TableHaving =
  | TableHavingLeaf
  | { kind: 'and' | 'or'; items: TableHaving[] }
  | { kind: 'not'; item: TableHaving }

/** `predicate` leaves are told apart by `op`, which is unique across them. */
const fieldLeaf = (value: unknown): z.ZodTypeAny => {
  const op = typeof value === 'object' && value !== null ? (value as { op?: unknown }).op : undefined
  switch (op) {
    case 'in': case 'notIn': return FieldSetSchema
    case 'isNull': case 'isNotNull': return FieldNullSchema
    case 'contains': case 'startsWith': return FieldTextSchema
    case 'inLast': return FieldInLastSchema
    case 'inCurrent': case 'inPrevious': return FieldCalendarSchema
    case 'inTable': case 'notInTable': return FieldLookupSchema
    default: return FieldComparisonSchema
  }
}

const metricLeaf = (value: unknown): z.ZodTypeAny => {
  const op = typeof value === 'object' && value !== null ? (value as { op?: unknown }).op : undefined
  switch (op) {
    case 'in': case 'notIn': return MetricSetSchema
    case 'isNull': case 'isNotNull': return MetricNullSchema
    default: return MetricComparisonSchema
  }
}

const tree = <T>(leaf: (value: unknown) => z.ZodTypeAny): z.ZodType<T> => {
  const node: z.ZodType<T> = z.lazy(() => z.unknown().superRefine((value, context) => {
    const kind = typeof value === 'object' && value !== null ? (value as { kind?: unknown }).kind : undefined
    const schema = kind === 'and' || kind === 'or'
      ? z.object({ kind: z.enum(['and', 'or']), items: z.array(node).min(1).max(TABLE_QUERY_LIMITS.maxBooleanItems) })
        .strict()
      : kind === 'not'
        ? z.object({ kind: z.literal('not'), item: node }).strict()
        : leaf(value)
    const parsed = schema.safeParse(value)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) context.addIssue({ ...issue, path: [...issue.path] })
    }
  })) as unknown as z.ZodType<T>
  return node
}

export const TablePredicateSchema: z.ZodType<TablePredicate> = tree<TablePredicate>(fieldLeaf)
export const TableHavingSchema: z.ZodType<TableHaving> = tree<TableHaving>(metricLeaf)

export const TableOrderSchema = z.object({
  /** A field in a records query; a dimension or metric id in an aggregate. */
  by: TableFieldKeySchema,
  dir: z.enum(['asc', 'desc']),
}).strict()
export type TableOrder = z.infer<typeof TableOrderSchema>

export const TableDimensionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('field'), field: TableFieldKeySchema, id: TableOutputIdSchema.optional() }).strict(),
  z.object({
    kind: z.literal('timeBucket'),
    field: TableFieldKeySchema,
    grain: z.enum(['day', 'week', 'month', 'year']),
    id: TableOutputIdSchema,
  }).strict(),
])
export type TableDimension = z.infer<typeof TableDimensionSchema>

export const TABLE_FIELD_METRIC_OPS = ['countDistinct', 'sum', 'avg', 'min', 'max'] as const
export const TableMetricSchema = z.union([
  z.object({ id: TableOutputIdSchema, op: z.literal('count'), where: TablePredicateSchema.optional() }).strict(),
  z.object({
    id: TableOutputIdSchema,
    op: z.enum(TABLE_FIELD_METRIC_OPS),
    field: TableFieldKeySchema,
    where: TablePredicateSchema.optional(),
  }).strict(),
])
export type TableMetric = z.infer<typeof TableMetricSchema>

const TakeSchema = z.number().int().min(1).max(TABLE_QUERY_LIMITS.maxTake)

/** Rows where any live text column contains this, whatever the capitals; combined with `where` by `and`. */
const SearchSchema = z.string().min(1).max(TABLE_QUERY_LIMITS.maxSearchLength)

export const TableRecordsQuerySchema = z.object({
  version: z.literal('0'),
  mode: z.literal('records'),
  from: TableKeySchema,
  /** Default: every live column, in order. */
  select: z.array(TableFieldKeySchema).min(1).max(TABLE_QUERY_LIMITS.maxSelect).optional(),
  where: TablePredicateSchema.optional(),
  search: SearchSchema.optional(),
  /** Default: creation order. The row id is always appended, so ordering is total. */
  order: z.array(TableOrderSchema).max(TABLE_QUERY_LIMITS.maxOrder).optional(),
  take: TakeSchema,
  /** From the previous page; valid only with the same query. */
  cursor: z.string().min(1).max(4_096).optional(),
}).strict()
export type TableRecordsQuery = z.infer<typeof TableRecordsQuerySchema>

export const TableAggregateQuerySchema = z.object({
  version: z.literal('0'),
  mode: z.literal('aggregate'),
  from: TableKeySchema,
  where: TablePredicateSchema.optional(),
  search: SearchSchema.optional(),
  /** None means one row of totals. */
  dimensions: z.array(TableDimensionSchema).max(TABLE_QUERY_LIMITS.maxDimensions),
  metrics: z.array(TableMetricSchema).min(1).max(TABLE_QUERY_LIMITS.maxMetrics),
  having: TableHavingSchema.optional(),
  order: z.array(TableOrderSchema).max(TABLE_QUERY_LIMITS.maxOrder).optional(),
  take: TakeSchema,
}).strict()
export type TableAggregateQuery = z.infer<typeof TableAggregateQuerySchema>

type PredicateNode = { kind?: unknown; items?: unknown; item?: unknown }

/** Nodes in a predicate tree, and the deepest run of boolean nodes below its root. */
export const tablePredicateShape = (predicate: TablePredicate | TableHaving): { nodes: number; depth: number } => {
  const walk = (node: PredicateNode, booleansAbove: number): { nodes: number; depth: number } => {
    if (node.kind === 'and' || node.kind === 'or' || node.kind === 'not') {
      const children = node.kind === 'not' ? [node.item] : (node.items as unknown[])
      const below = children.map((child) => walk(child as PredicateNode, booleansAbove + 1))
      return {
        nodes: 1 + below.reduce((sum, child) => sum + child.nodes, 0),
        depth: Math.max(booleansAbove, ...below.map((child) => child.depth)),
      }
    }
    return { nodes: 1, depth: Math.max(0, booleansAbove - 1) }
  }
  return walk(predicate as PredicateNode, 0)
}

/** The structural limits a whole document must keep, as zod issues at their JSON paths. */
const checkStructure = (
  query: TableRecordsQuery | TableAggregateQuery,
  context: z.RefinementCtx,
): void => {
  const trees: Array<{ path: (string | number)[]; predicate: TablePredicate | TableHaving }> = []
  if (query.where) trees.push({ path: ['where'], predicate: query.where })
  if (query.mode === 'aggregate') {
    query.metrics.forEach((metric, index) => {
      if (metric.where) trees.push({ path: ['metrics', index, 'where'], predicate: metric.where })
    })
    if (query.having) trees.push({ path: ['having'], predicate: query.having })
  }
  let nodes = 0
  for (const { path, predicate } of trees) {
    const shape = tablePredicateShape(predicate)
    nodes += shape.nodes
    if (shape.depth > TABLE_QUERY_LIMITS.maxBooleanDepthBelowRoot) {
      context.addIssue({ code: z.ZodIssueCode.custom, path, params: { refusal: 'too_deep' },
        message: `Conditions nest at most ${TABLE_QUERY_LIMITS.maxBooleanDepthBelowRoot} levels below the first.` })
    }
  }
  if (nodes > TABLE_QUERY_LIMITS.maxPredicateNodes) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: [], params: { refusal: 'too_many_nodes' },
      message: `A query holds at most ${TABLE_QUERY_LIMITS.maxPredicateNodes} conditions.` })
  }
  if (new TextEncoder().encode(JSON.stringify(query)).byteLength > TABLE_QUERY_LIMITS.maxDocumentBytes) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: [], params: { refusal: 'document_too_large' },
      message: `A query document is at most ${TABLE_QUERY_LIMITS.maxDocumentBytes / 1024} KiB.` })
  }
}

/**
 * The query document. The per-node limits (items, `in` values, `take`,
 * dimensions, metrics) are part of each shape; the whole-document limits
 * (node count, depth, size) are checked here and name their refusal code in
 * the issue's `params.refusal`.
 */
export const TableQuerySchema = z.discriminatedUnion('mode', [TableRecordsQuerySchema, TableAggregateQuerySchema])
  .superRefine(checkStructure)
export type TableQuery = z.infer<typeof TableRecordsQuerySchema> | z.infer<typeof TableAggregateQuerySchema>

/** One output column of a result: a field of a records query, or a dimension or metric of an aggregate. */
export const TableResultColumnSchema = z.object({
  key: TableFieldKeySchema,
  name: z.string().min(1).max(200),
  kind: z.enum(['text', 'integer', 'decimal', 'boolean', 'date', 'instant', 'enum']),
  source: z.enum(['column', 'reserved', 'dimension', 'metric']),
  /** The live column it reads, when it reads one. */
  columnId: z.string().uuid().nullable(),
}).strict()
export type TableResultColumn = z.infer<typeof TableResultColumnSchema>
