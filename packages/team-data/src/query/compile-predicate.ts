import type {
  TableColumnKind,
  TableFieldPredicate,
  TableHaving,
  TableHavingLeaf,
  TablePredicate,
  TableScalar,
} from '@nessie/schemas'

import { quoteTdTable } from '../identifiers.js'
import type { TableCatalog } from '../types.js'
import { isLeaf, resolveField, searchColumns, type ResolvedField } from './fields.js'
import { PG_TYPE, SqlParams, bindScalar, columnRef, ordered } from './sql.js'

// Predicates to SQL. Every identifier is a physical name from the catalog;
// every value, needle, list, unit and the anchor is a bound parameter.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "The query document"

/** What compiling needs besides the query: the instant relative time reads, its zone, and the other tables. */
export type QueryCompileContext = {
  anchor: Date
  /** An IANA zone: the team's when it has one, `UTC` otherwise. */
  timeZone: string
  /** The other tables of the team the caller may read; `inTable` reads their live rows. */
  otherTables: readonly TableCatalog[]
}

export type PredicateCompiler = {
  catalog: TableCatalog
  alias: string
  params: SqlParams
  context: QueryCompileContext
}

const LOOKUP_ALIAS = 'o'
const INTERVAL: Record<'day' | 'week' | 'month', string> = { day: '1 day', week: '1 week', month: '1 month' }

const fieldOf = (compiler: PredicateCompiler, key: string): ResolvedField => {
  const field = resolveField(compiler.catalog, key)
  if (!field) throw new Error('[team-data] compiled a field the validator did not resolve; validate first')
  return field
}

const bind = (compiler: PredicateCompiler, kind: TableColumnKind, value: TableScalar): string =>
  compiler.params.add(bindScalar(kind, value), PG_TYPE[kind])

/** A comparison of a cell with one bound value; `lower()` on both sides when asked. */
const compare = (
  expr: string, kind: TableColumnKind, op: string, value: string, caseInsensitive: boolean,
): string => {
  const left = caseInsensitive ? `lower(${expr})` : expr
  const right = caseInsensitive ? `lower(${value})` : value
  const symbol = { eq: '=', ne: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=' }[op]
  if (!symbol) throw new Error('[team-data] unknown comparison')
  if (op === 'eq' || op === 'ne') return `(${left} ${symbol} ${right})`
  return `(${ordered(left, kind)} ${symbol} ${right})`
}

const list = (
  compiler: PredicateCompiler, expr: string, kind: TableColumnKind,
  values: readonly TableScalar[], negate: boolean, caseInsensitive: boolean,
): string => {
  const array = compiler.params.add(values.map((value) => bindScalar(kind, value)), `${PG_TYPE[kind]}[]`)
  if (caseInsensitive) {
    const lowered = `(SELECT lower(x) FROM unnest(${array}) AS x)`
    return negate ? `(lower(${expr}) <> ALL ${lowered})` : `(lower(${expr}) = ANY ${lowered})`
  }
  return negate ? `(${expr} <> ALL (${array}))` : `(${expr} = ANY (${array}))`
}

const literalText = (compiler: PredicateCompiler, expr: string, op: 'contains' | 'startsWith',
  value: string, caseInsensitive: boolean): string => {
  const needle = compiler.params.add(value.normalize('NFC'), 'text')
  const cell = caseInsensitive ? `lower(${expr})` : expr
  const sought = caseInsensitive ? `lower(${needle})` : needle
  return op === 'contains'
    ? `(strpos(${cell}, ${sought}) > 0)`
    : `(left(${cell}, char_length(${sought})) = ${sought})`
}

/** The anchor, read in the zone, as a timestamp without a zone. */
const localAnchor = (compiler: PredicateCompiler): { anchor: string; zone: string; local: string } => {
  const anchor = compiler.params.once('anchor', compiler.context.anchor.toISOString(), 'timestamptz')
  const zone = compiler.params.once('zone', compiler.context.timeZone, 'text')
  return { anchor, zone, local: `(${anchor} AT TIME ZONE ${zone})` }
}

/** `[start, end)` for the relative-time operators, as the cell's own type. */
const relative = (
  compiler: PredicateCompiler, expr: string, kind: TableColumnKind,
  leaf: Extract<TableFieldPredicate, { op: 'inLast' | 'inCurrent' | 'inPrevious' }>,
): string => {
  const { anchor, zone, local } = localAnchor(compiler)
  const step = compiler.params.add(INTERVAL[leaf.unit], 'interval')
  const asInstant = (timestamp: string) => `((${timestamp}) AT TIME ZONE ${zone})`
  const asDate = (timestamp: string) => `((${timestamp})::date)`
  const at = kind === 'date' ? asDate : asInstant
  let start: string
  let end: string
  if (leaf.op === 'inLast') {
    const amount = compiler.params.add(leaf.amount, 'integer')
    start = at(`${local} - ${amount} * ${step}`)
    end = kind === 'date' ? `(${asDate(local)} + 1)` : anchor
  } else {
    const unit = compiler.params.add(leaf.unit, 'text')
    const current = `date_trunc(${unit}, ${local})`
    const [from, to] = leaf.op === 'inCurrent' ? [current, `${current} + ${step}`] : [`${current} - ${step}`, current]
    start = at(from)
    end = at(to)
  }
  return `(${expr} >= ${start} AND ${expr} < ${end})`
}

/** `inTable`: the cell equals the other table's column in one of its live rows; empty cells never match. */
const lookup = (
  compiler: PredicateCompiler, expr: string,
  leaf: Extract<TableFieldPredicate, { op: 'inTable' | 'notInTable' }>,
): string => {
  const other = leaf.table === compiler.catalog.table.key
    ? compiler.catalog
    : compiler.context.otherTables.find((candidate) => candidate.table.key === leaf.table)
  const column = other ? resolveField(other, leaf.column) : null
  if (!other || !column) throw new Error('[team-data] compiled a lookup the validator did not resolve; validate first')
  const theirs = columnRef(LOOKUP_ALIAS, column.physical)
  const equal = leaf.caseInsensitive ? `lower(${theirs}) = lower(${expr})` : `${theirs} = ${expr}`
  const exists = `EXISTS (SELECT 1 FROM ${quoteTdTable(other.table.physical)} AS "${LOOKUP_ALIAS}" `
    + `WHERE ${columnRef(LOOKUP_ALIAS, '_deleted_at')} IS NULL AND ${equal})`
  return leaf.op === 'inTable' ? `(${expr} IS NOT NULL AND ${exists})` : `(${expr} IS NULL OR NOT ${exists})`
}

const leafSql = (compiler: PredicateCompiler, leaf: TableFieldPredicate): string => {
  const field = fieldOf(compiler, leaf.field)
  const expr = columnRef(compiler.alias, field.physical)
  switch (leaf.op) {
    case 'eq': case 'ne': case 'lt': case 'lte': case 'gt': case 'gte':
      return compare(expr, field.kind, leaf.op, bind(compiler, field.kind, leaf.value), leaf.caseInsensitive === true)
    case 'in': case 'notIn':
      return list(compiler, expr, field.kind, leaf.values, leaf.op === 'notIn', leaf.caseInsensitive === true)
    case 'isNull': return `(${expr} IS NULL)`
    case 'isNotNull': return `(${expr} IS NOT NULL)`
    case 'contains': case 'startsWith':
      return literalText(compiler, expr, leaf.op, leaf.value, leaf.caseInsensitive === true)
    case 'inLast': case 'inCurrent': case 'inPrevious':
      return relative(compiler, expr, field.kind, leaf)
    case 'inTable': case 'notInTable':
      return lookup(compiler, expr, leaf)
  }
}

/**
 * The word between a group's items. A constant chosen by comparison, never
 * the query's own string: a caller that skipped validation must not be able
 * to put text into the statement through `kind`.
 */
const joiner = (kind: string): string => {
  if (kind === 'and') return ' AND '
  if (kind === 'or') return ' OR '
  throw new Error('[team-data] compiled a group that is neither and nor or; validate first')
}

/** A predicate tree as one parenthesised boolean expression. */
export const predicateSql = (compiler: PredicateCompiler, predicate: TablePredicate): string => {
  if (isLeaf<TableFieldPredicate>(predicate)) return leafSql(compiler, predicate)
  if (predicate.kind === 'not') return `(NOT ${predicateSql(compiler, predicate.item)})`
  return `(${predicate.items.map((item) => predicateSql(compiler, item)).join(joiner(predicate.kind))})`
}

/** `search`: any live text column contains the string, whatever the capitals. No text column: no row. */
export const searchSql = (compiler: PredicateCompiler, search: string): string => {
  const columns = searchColumns(compiler.catalog)
  if (!columns.length) return '(FALSE)'
  const needle = compiler.params.add(search.normalize('NFC'), 'text')
  return `(${columns.map((column) =>
    `strpos(lower(${columnRef(compiler.alias, column.physical)}), lower(${needle})) > 0`).join(' OR ')})`
}

/** A metric's aggregate expression and its result kind, for `having`. */
export type MetricSql = { expr: string; kind: TableColumnKind }

const havingLeafSql = (
  compiler: PredicateCompiler, metrics: ReadonlyMap<string, MetricSql>, leaf: TableHavingLeaf,
): string => {
  const metric = metrics.get(leaf.metric)
  if (!metric) throw new Error('[team-data] compiled a metric the validator did not resolve; validate first')
  switch (leaf.op) {
    case 'isNull': return `(${metric.expr} IS NULL)`
    case 'isNotNull': return `(${metric.expr} IS NOT NULL)`
    case 'in': case 'notIn':
      return list(compiler, metric.expr, metric.kind, leaf.values, leaf.op === 'notIn', false)
    default:
      return compare(metric.expr, metric.kind, leaf.op, bind(compiler, metric.kind, leaf.value), false)
  }
}

export const havingSql = (
  compiler: PredicateCompiler, metrics: ReadonlyMap<string, MetricSql>, having: TableHaving,
): string => {
  if (isLeaf<TableHavingLeaf>(having)) return havingLeafSql(compiler, metrics, having)
  if (having.kind === 'not') return `(NOT ${havingSql(compiler, metrics, having.item)})`
  return `(${having.items.map((item) => havingSql(compiler, metrics, item)).join(joiner(having.kind))})`
}

/**
 * A validated predicate as SQL over `alias`, for the row writer's
 * `updateWhere` and `deleteWhere`. Parameters start at `firstParameter`, so
 * the caller's own come first. The live-row condition is not included: the
 * caller adds `"<alias>"."_deleted_at" IS NULL` itself.
 */
export const compilePredicate = (
  predicate: TablePredicate,
  catalog: TableCatalog,
  context: QueryCompileContext & { alias?: string; firstParameter?: number },
): { text: string; values: unknown[] } => {
  const params = new SqlParams(context.firstParameter ?? 1)
  const text = predicateSql({ catalog, alias: context.alias ?? 'r', params, context }, predicate)
  return { text, values: params.values }
}

/**
 * A filter and a search as one expression, over `alias`: what a write by
 * filter acts on is exactly what a query with the same `where` and `search`
 * reads. The search is joined by `AND`, as in a query.
 */
export const compileFilter = (
  filter: { where: TablePredicate; search?: string },
  catalog: TableCatalog,
  context: QueryCompileContext & { alias?: string; firstParameter?: number },
): { text: string; values: unknown[] } => {
  const params = new SqlParams(context.firstParameter ?? 1)
  const compiler = { catalog, alias: context.alias ?? 'r', params, context }
  const where = predicateSql(compiler, filter.where)
  const text = filter.search ? `(${where} AND ${searchSql(compiler, filter.search)})` : where
  return { text, values: params.values }
}
