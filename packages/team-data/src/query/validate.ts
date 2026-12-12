import {
  TABLE_QUERY_LIMITS,
  TablePredicateSchema,
  TableQuerySchema,
  tablePredicateShape,
  type TableAggregateQuery,
  type TableColumnKind,
  type TableDimension,
  type TableMetric,
  type TableQuery,
  type TableRecordsQuery,
  type TableRefusal,
} from '@nessie/schemas'

import type { TableCatalog } from '../types.js'
import { isNumeric, isTemporal, resolveField } from './fields.js'
import { kindWords, refusal, sortRefusals, type Path } from './refusals.js'
import { checkHaving, checkPredicate, unknownField, type PredicateScope } from './validate-predicate.js'

// The validator: every rule the query document must keep before any SQL
// exists. Pure: the same document and catalog give the same refusals, in the
// same order. docs/plans/2026-11-17-team-databases/data-and-queries.md

export type QueryValidation =
  | { ok: true; query: TableQuery }
  | { ok: false; refusals: TableRefusal[] }

/** A dimension's output id: its `id`, or the field it groups by. */
export const dimensionId = (dimension: TableDimension): string => dimension.id ?? dimension.field

type ZodIssue = NonNullable<ReturnType<typeof TableQuerySchema.safeParse>['error']>['issues'][number]

const METRIC_OPS_FOR_FIELDS = ['countDistinct', 'sum', 'avg', 'min', 'max'] as const

/** What a metric answers: counts are whole numbers, sums and averages exact decimals; least and most keep the kind. */
export const metricKind = (metric: TableMetric, fieldKind: TableColumnKind | null): TableColumnKind => {
  switch (metric.op) {
    case 'count': case 'countDistinct': return 'integer'
    case 'sum': case 'avg': return 'decimal'
    case 'min': case 'max': return fieldKind ?? 'text'
  }
}

const metricOpsFor = (kind: TableColumnKind): string[] =>
  METRIC_OPS_FOR_FIELDS.filter((op) => {
    if (op === 'sum' || op === 'avg') return isNumeric(kind)
    if (op === 'min' || op === 'max') return kind !== 'boolean'
    return true
  })

const issueCode = (issue: ZodIssue): TableRefusal['code'] => {
  const params = (issue as { params?: { refusal?: unknown } }).params
  if (issue.code === 'custom' && typeof params?.refusal === 'string') return params.refusal as TableRefusal['code']
  const last = issue.path.at(-1)
  if (issue.code === 'too_big' && last === 'items') return 'too_many_items'
  if (issue.code === 'too_big' && last === 'values') return 'too_many_values'
  return 'invalid_document'
}

const issueRefusal = (issue: ZodIssue, prefix: Path = []): TableRefusal => {
  const code = issueCode(issue)
  const sentence = /[.!?]$/.test(issue.message) ? issue.message : `${issue.message}.`
  const message = code === 'invalid_document'
    ? `The query document does not fit its shape here: ${sentence}`
    : sentence
  return refusal(code, [...prefix, ...issue.path], message)
}

const checkFrom = (query: TableQuery, catalog: TableCatalog, out: TableRefusal[]): void => {
  if (query.from !== catalog.table.key) {
    out.push(refusal('unknown_table', ['from'],
      `This query is run on the table "${catalog.table.key}", so "from" must name it.`, [catalog.table.key]))
  }
}

const checkRecords = (query: TableRecordsQuery, scope: PredicateScope, out: TableRefusal[]): void => {
  const seen = new Set<string>()
  query.select?.forEach((key, index) => {
    if (!resolveField(scope.catalog, key)) out.push(unknownField(scope.catalog, key, ['select', index]))
    else if (seen.has(key)) out.push(refusal('invalid_document', ['select', index], `"${key}" is selected twice.`))
    seen.add(key)
  })
  if (query.where) checkPredicate(query.where, scope, ['where'], out)
  query.order?.forEach((order, index) => {
    if (!resolveField(scope.catalog, order.by)) out.push(unknownField(scope.catalog, order.by, ['order', index, 'by']))
  })
}

const checkAggregate = (query: TableAggregateQuery, scope: PredicateScope, out: TableRefusal[]): void => {
  const outputs = new Set<string>()
  const claim = (id: string, path: Path): void => {
    if (outputs.has(id)) {
      out.push(refusal('invalid_document', path,
        `"${id}" names two outputs; give each dimension and metric its own id.`))
    }
    outputs.add(id)
  }
  query.dimensions.forEach((dimension, index) => {
    const path: Path = ['dimensions', index]
    const field = resolveField(scope.catalog, dimension.field)
    if (!field) out.push(unknownField(scope.catalog, dimension.field, [...path, 'field']))
    else if (dimension.kind === 'timeBucket' && !isTemporal(field.kind)) {
      out.push(refusal('operator_not_allowed', [...path, 'kind'],
        `"${field.key}" holds ${kindWords(field.kind)}; only dates and dates with times group by a time bucket.`,
        ['field']))
    }
    claim(dimensionId(dimension), dimension.id === undefined ? [...path, 'field'] : [...path, 'id'])
  })
  const metricKinds = new Map<string, TableColumnKind>()
  query.metrics.forEach((metric, index) => {
    const path: Path = ['metrics', index]
    let fieldKind: TableColumnKind | null = null
    if (metric.op !== 'count') {
      const field = resolveField(scope.catalog, metric.field)
      if (!field) out.push(unknownField(scope.catalog, metric.field, [...path, 'field']))
      else if (!metricOpsFor(field.kind).includes(metric.op)) {
        out.push(refusal('operator_not_allowed', [...path, 'op'],
          `"${metric.op}" does not apply to "${field.key}", which holds ${kindWords(field.kind)}.`,
          ['count', ...metricOpsFor(field.kind)]))
      } else fieldKind = field.kind
    }
    if (metric.where) checkPredicate(metric.where, scope, [...path, 'where'], out)
    claim(metric.id, [...path, 'id'])
    if (!metricKinds.has(metric.id)) metricKinds.set(metric.id, metricKind(metric, fieldKind))
  })
  if (query.where) checkPredicate(query.where, scope, ['where'], out)
  if (query.having) checkHaving(query.having, metricKinds, ['having'], out)
  query.order?.forEach((order, index) => {
    if (!outputs.has(order.by)) {
      out.push(refusal('unknown_field', ['order', index, 'by'],
        `An aggregate orders by its dimension and metric ids; "${order.by}" is neither.`, [...outputs]))
    }
  })
}

const scopeOf = (catalog: TableCatalog, otherTables: readonly TableCatalog[]): PredicateScope => ({
  catalog,
  others: new Map(otherTables.filter((other) => other.table.key !== catalog.table.key)
    .map((other) => [other.table.key, other])),
})

/**
 * Check a query document against the table it reads and the other tables
 * of the team the caller may read (an `inTable` naming any other table is
 * refused exactly as a missing one). The shape is checked first; a document
 * that does not fit it earns only its shape refusals.
 */
export const validateQuery = (
  input: unknown, catalog: TableCatalog, otherTables: readonly TableCatalog[],
): QueryValidation => {
  const parsed = TableQuerySchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, refusals: sortRefusals(parsed.error.issues.map((issue) => issueRefusal(issue))) }
  }
  const query = parsed.data as TableQuery
  const scope = scopeOf(catalog, otherTables)
  const out: TableRefusal[] = []
  checkFrom(query, catalog, out)
  if (query.mode === 'records') checkRecords(query, scope, out)
  else checkAggregate(query, scope, out)
  return out.length ? { ok: false, refusals: sortRefusals(out) } : { ok: true, query }
}

/** The predicate rules alone, for the row writer's `updateWhere` and `deleteWhere`. */
export const validatePredicate = (
  input: unknown, catalog: TableCatalog, otherTables: readonly TableCatalog[], path: Path = ['where'],
): TableRefusal[] => {
  const parsed = TablePredicateSchema.safeParse(input)
  if (!parsed.success) return sortRefusals(parsed.error.issues.map((issue) => issueRefusal(issue, path)))
  const out: TableRefusal[] = []
  const shape = tablePredicateShape(parsed.data)
  if (shape.nodes > TABLE_QUERY_LIMITS.maxPredicateNodes) {
    out.push(refusal('too_many_nodes', path,
      `A filter holds at most ${TABLE_QUERY_LIMITS.maxPredicateNodes} conditions.`))
  }
  if (shape.depth > TABLE_QUERY_LIMITS.maxBooleanDepthBelowRoot) {
    out.push(refusal('too_deep', path,
      `Conditions nest at most ${TABLE_QUERY_LIMITS.maxBooleanDepthBelowRoot} levels below the first.`))
  }
  checkPredicate(parsed.data, scopeOf(catalog, otherTables), path, out)
  return sortRefusals(out)
}
