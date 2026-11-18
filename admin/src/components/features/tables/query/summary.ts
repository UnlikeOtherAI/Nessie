import type { TableDimension, TableMetric, TableOrder } from '@nessie/schemas'
import i18n from '../../../../i18n/i18n'
import type { TableSummaryParts } from '../query-state'
import { isNumberKind, isTemporalKind, type QueryField } from './fields'

// Summarise: "Group rows by" one to three columns (a date by day, week, month
// or year) and "Show for each group" what the person picks. Each choice is
// one dimension or metric of the aggregate the grid then runs.
// docs/plans/2026-11-17-team-databases/interface.md → "Filter, Sort, Columns, Summarise"

export const MAX_GROUPS = 3
export const GRAINS = ['day', 'week', 'month', 'year'] as const
export type Grain = (typeof GRAINS)[number]

export type GroupBy = { field: string; grain: Grain | null }

export const MEASURE_OPS = ['count', 'filled', 'sum', 'avg', 'min', 'max', 'countDistinct'] as const
export type MeasureOp = (typeof MEASURE_OPS)[number]
/** One thing shown for each group: Number of rows needs no column, every other measure names one. */
export type Measure = { op: MeasureOp; field: string | null }

export type SummaryDraft = { groups: GroupBy[]; measures: Measure[] }

export const NUMBER_OF_ROWS: Measure = { op: 'count', field: null }

/** The measures a column offers: a value in it and different values for any; figures for numbers; ends for dates. */
export const measureOpsFor = (field: QueryField): MeasureOp[] => {
  if (isNumberKind(field.kind)) return ['filled', 'sum', 'avg', 'min', 'max', 'countDistinct']
  if (isTemporalKind(field.kind)) return ['filled', 'min', 'max', 'countDistinct']
  return ['filled', 'countDistinct']
}

const MAX_KEY = 63
/** A dimension's output id: the column's key, or the key and its grain for a date by week. */
const groupId = (group: GroupBy): string =>
  group.grain ? `${group.field.slice(0, MAX_KEY - group.grain.length - 1)}_${group.grain}` : group.field

/**
 * The aggregate's parts for the draft. The bar's Summarise is a summary once
 * it groups by something. The question builder also takes totals with no
 * group ("how many…"): a summary once it groups or shows anything.
 */
export const summaryParts = (draft: SummaryDraft, totals = false): TableSummaryParts | null => {
  if (draft.groups.length === 0 && (!totals || draft.measures.length === 0)) return null
  const dimensions: TableDimension[] = draft.groups.slice(0, MAX_GROUPS).map((group) => group.grain
    ? { kind: 'timeBucket', field: group.field, grain: group.grain, id: groupId(group) }
    : { kind: 'field', field: group.field })
  const measures = draft.measures.length > 0 ? draft.measures : [NUMBER_OF_ROWS]
  const metrics: TableMetric[] = measures.map((measure, index): TableMetric => {
    const id = `m${index + 1}`
    if (measure.op === 'count' || !measure.field) return { id, op: 'count' }
    if (measure.op === 'filled') {
      return { id, op: 'count', where: { kind: 'predicate', field: measure.field, op: 'isNotNull' } }
    }
    return { id, op: measure.op, field: measure.field }
  })
  return { dimensions, metrics }
}

/** What a metric shows, as a measure; null for one Summarise has no words for. */
export const measureOf = (metric: TableMetric): Measure | null => {
  if (metric.op === 'count') {
    if (!metric.where) return NUMBER_OF_ROWS
    const where = metric.where
    return where.kind === 'predicate' && where.op === 'isNotNull' ? { op: 'filled', field: where.field } : null
  }
  return metric.where ? null : { op: metric.op, field: metric.field }
}

/**
 * The draft a summary is, for the popover and the builder; null when it
 * cannot be drawn and stays as code. With none, the bar starts from Number
 * of rows and the builder (`totals`) from nothing, which is rows.
 */
export const summaryDraftOf = (summary: TableSummaryParts | null, totals = false): SummaryDraft | null => {
  if (!summary) return { groups: [], measures: totals ? [] : [NUMBER_OF_ROWS] }
  if (summary.having || summary.dimensions.length > MAX_GROUPS) return null
  const groups = summary.dimensions.map((dimension): GroupBy =>
    ({ field: dimension.field, grain: dimension.kind === 'timeBucket' ? dimension.grain : null }))
  const measures = summary.metrics.map(measureOf)
  if (measures.some((measure) => measure === null)) return null
  return { groups, measures: measures as Measure[] }
}

/** "Number of rows", "Total of Capacity", "Rows with a value in Email": what a measure is called. */
export const measureName = (measure: Measure, fields: ReadonlyMap<string, QueryField>): string => {
  const column = measure.field ? fields.get(measure.field)?.name ?? measure.field : ''
  return i18n.t(`tablesQuery:summarise.measure.${measure.op}`, { column })
}

/** "Town", or "Opened, by month". */
export const groupName = (group: GroupBy, fields: ReadonlyMap<string, QueryField>): string => {
  const column = fields.get(group.field)?.name ?? group.field
  return group.grain ? i18n.t(`tablesQuery:summarise.grainName.${group.grain}`, { column }) : column
}

/** The name an aggregate's output column has: its group, or its measure. */
export const outputName = (
  key: string, summary: TableSummaryParts, fields: ReadonlyMap<string, QueryField>,
): string | null => {
  const dimension = summary.dimensions.find((candidate) => (candidate.id ?? candidate.field) === key)
  if (dimension) {
    return groupName({ field: dimension.field, grain: dimension.kind === 'timeBucket' ? dimension.grain : null },
      fields)
  }
  const metric = summary.metrics.find((candidate) => candidate.id === key)
  const measure = metric ? measureOf(metric) : null
  return measure ? measureName(measure, fields) : null
}

/** What an aggregate can be sorted by: each group, then each measure. */
export const summaryOutputs = (summary: TableSummaryParts): string[] => [
  ...summary.dimensions.map((dimension) => dimension.id ?? dimension.field),
  ...summary.metrics.map((metric) => metric.id),
]

/** A sort that still names something: after a summary changes, sorts on what it no longer has go. */
export const keptOrder = (order: readonly TableOrder[], available: readonly string[]): TableOrder[] =>
  order.filter((entry) => available.includes(entry.by))
