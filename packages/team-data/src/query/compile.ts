import type {
  TableAggregateQuery,
  TableColumnKind,
  TableQuery,
  TableRecordsQuery,
  TableResultColumn,
} from '@nessie/schemas'

import { quoteTdTable } from '../identifiers.js'
import type { TableCatalog } from '../types.js'
import {
  havingSql,
  predicateSql,
  searchSql,
  type MetricSql,
  type PredicateCompiler,
  type QueryCompileContext,
} from './compile-predicate.js'
import { orderedColumns, resolveField, type ResolvedField } from './fields.js'
import { BYTES, PG_TYPE, SqlParams, columnRef, ordered, wireSql } from './sql.js'
import { dimensionId, metricKind } from './validate.js'

// The compiler: a validated query document to one statement. Pure: the same
// query, catalog and context give the same text and values.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "The query document"

/**
 * Where the previous page ended: its last row's id and the text of its order
 * values. `values: null` reads them from that row instead (a soft-deleted row
 * keeps its cells), for a position too long to carry in a cursor.
 */
export type RecordsPosition = { id: string; values: readonly (string | null)[] | null }

export type CompileQueryContext = QueryCompileContext & { after?: RecordsPosition }

/** One output of the statement: the alias it is read from and the result column it becomes. */
export type CompiledOutput = { alias: string; kind: TableColumnKind; column: TableResultColumn }

export type CompiledQuery = {
  text: string
  values: unknown[]
  mode: TableQuery['mode']
  outputs: CompiledOutput[]
  /** Records only: the kinds of the order keys a cursor carries (`_k0`, `_k1`, …), the row id excluded. */
  orderKinds: TableColumnKind[]
}

const ROW = 'r'
const KEY_ROW = 'k'

const fieldOf = (catalog: TableCatalog, key: string): ResolvedField => {
  const field = resolveField(catalog, key)
  if (!field) throw new Error('[team-data] compiled a field the validator did not resolve; validate first')
  return field
}

const resultColumn = (field: ResolvedField, key = field.key): TableResultColumn => ({
  key,
  name: field.source === 'column' ? field.column.name : field.name,
  kind: field.kind,
  source: field.source,
  columnId: field.source === 'column' ? field.column.id : null,
})

/** `min` or `max`, chosen by comparison so the query's own string never reaches the statement. */
const extreme = (op: string): 'min' | 'max' => {
  if (op === 'min') return 'min'
  if (op === 'max') return 'max'
  throw new Error('[team-data] compiled a metric the validator did not allow; validate first')
}

const term = (expr: string, kind: TableColumnKind, dir: 'asc' | 'desc'): string =>
  `${ordered(expr, kind)} ${dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`

/** The rows a query reads: live, matching `where`, matching `search`. */
const baseWhere = (compiler: PredicateCompiler, query: TableQuery): string => [
  `${columnRef(ROW, '_deleted_at')} IS NULL`,
  ...(query.where ? [predicateSql(compiler, query.where)] : []),
  ...(query.search ? [searchSql(compiler, query.search)] : []),
].join(' AND ')

type OrderKey = { physical: string; kind: TableColumnKind; dir: 'asc' | 'desc' }

/** Rows after the position, in the order `keys` then id: `(k1 after) OR (k1 equal AND (k2 after OR …))`. */
const keysetSql = (
  params: SqlParams, catalog: TableCatalog, keys: readonly OrderKey[], after: RecordsPosition,
): string => {
  if (after.values && after.values.length !== keys.length) {
    throw new Error('[team-data] a cursor position does not match the query order')
  }
  const id = params.add(after.id, 'text')
  const table = quoteTdTable(catalog.table.physical)
  let chain = `(${columnRef(ROW, 'id')} ${BYTES} > ${id})`
  for (let index = keys.length - 1; index >= 0; index -= 1) {
    const key = keys[index]!
    const value = after.values
      ? params.add(after.values[index], PG_TYPE[key.kind])
      : `(SELECT ${columnRef(KEY_ROW, key.physical)} FROM ${table} AS "${KEY_ROW}" `
        + `WHERE ${columnRef(KEY_ROW, 'id')} = ${id})`
    const cell = columnRef(ROW, key.physical)
    const beyond = `(${value} IS NOT NULL AND (${ordered(cell, key.kind)} ${key.dir === 'asc' ? '>' : '<'} ${value}`
      + ` OR ${cell} IS NULL))`
    const equal = `((${value} IS NULL AND ${cell} IS NULL) OR ${cell} = ${value})`
    chain = `(${beyond} OR (${equal} AND ${chain}))`
  }
  return chain
}

const compileRecords = (
  query: TableRecordsQuery, catalog: TableCatalog, context: CompileQueryContext,
): CompiledQuery => {
  const params = new SqlParams()
  const compiler: PredicateCompiler = { catalog, alias: ROW, params, context }
  const table = `${quoteTdTable(catalog.table.physical)} AS "${ROW}"`
  const base = baseWhere(compiler, query)
  const fields = (query.select ?? orderedColumns(catalog).map((column) => column.key))
    .map((key) => fieldOf(catalog, key))
  const keys: OrderKey[] = query.order?.length
    ? query.order.map((order) => {
      const field = fieldOf(catalog, order.by)
      return { physical: field.physical, kind: field.kind, dir: order.dir }
    })
    : [{ physical: '_seq', kind: 'integer', dir: 'asc' }]
  const where = context.after ? `${base} AND ${keysetSql(params, catalog, keys, context.after)}` : base
  const limit = params.add(query.take + 1, 'integer')
  const inner = [
    `SELECT ${columnRef(ROW, 'id')} AS "_id", ${columnRef(ROW, '_version')} AS "_version"`,
    ...fields.map((field, index) => `, ${columnRef(ROW, field.physical)} AS "v${index}"`),
    ...keys.map((key, index) => `, ${columnRef(ROW, key.physical)} AS "_o${index}"`),
    ` FROM ${table} WHERE ${where}`,
    ` ORDER BY ${[...keys.map((key) => term(columnRef(ROW, key.physical), key.kind, key.dir)),
      `${columnRef(ROW, 'id')} ${BYTES} ASC`].join(', ')}`,
    ` LIMIT ${limit}`,
  ].join('')
  const text = [
    'SELECT "c"."_total", "p"."_id", "p"."_version"',
    ...fields.map((field, index) => `, ${wireSql(`"p"."v${index}"`, field.kind)} AS "v${index}"`),
    ...keys.map((_, index) => `, ("p"."_o${index}")::text AS "_k${index}"`),
    ` FROM (SELECT count(*)::text AS "_total" FROM ${table} WHERE ${base}) AS "c"`,
    ` LEFT JOIN (${inner}) AS "p" ON TRUE`,
    ` ORDER BY ${[...keys.map((key, index) => term(`"p"."_o${index}"`, key.kind, key.dir)),
      `"p"."_id" ${BYTES} ASC`].join(', ')}`,
  ].join('')
  return {
    text,
    values: params.values,
    mode: 'records',
    outputs: fields.map((field, index) => ({ alias: `v${index}`, kind: field.kind, column: resultColumn(field) })),
    orderKinds: keys.map((key) => key.kind),
  }
}

const compileAggregate = (
  query: TableAggregateQuery, catalog: TableCatalog, context: CompileQueryContext,
): CompiledQuery => {
  const params = new SqlParams()
  const compiler: PredicateCompiler = { catalog, alias: ROW, params, context }
  const base = baseWhere(compiler, query)
  const outputs: CompiledOutput[] = []
  const dimensionSql = query.dimensions.map((dimension, index) => {
    const field = fieldOf(catalog, dimension.field)
    const cell = columnRef(ROW, field.physical)
    const alias = `d${index}`
    const id = dimensionId(dimension)
    if (dimension.kind === 'field') {
      outputs.push({ alias, kind: field.kind, column: { ...resultColumn(field, id), source: 'dimension' } })
      return `${cell} AS "${alias}"`
    }
    const grain = params.add(dimension.grain, 'text')
    const local = field.kind === 'instant'
      ? `${cell} AT TIME ZONE ${params.once('zone', context.timeZone, 'text')}`
      : `${cell}::timestamp`
    outputs.push({ alias, kind: 'date', column: { ...resultColumn(field, id), kind: 'date', source: 'dimension' } })
    return `(date_trunc(${grain}, ${local}))::date AS "${alias}"`
  })
  const metrics = new Map<string, MetricSql>()
  const metricSql = query.metrics.map((metric, index) => {
    const field = metric.op === 'count' ? null : fieldOf(catalog, metric.field)
    const kind = metricKind(metric, field?.kind ?? null)
    const filter = metric.where ? ` FILTER (WHERE ${predicateSql(compiler, metric.where)})` : ''
    const cell = field ? columnRef(ROW, field.physical) : ''
    const expr = metric.op === 'count' ? `count(*)${filter}`
      : metric.op === 'countDistinct' ? `count(DISTINCT ${cell})${filter}`
        : metric.op === 'avg' ? `trim_scale(avg(${cell})${filter})`
          : metric.op === 'sum' ? `sum(${cell})${filter}`
            : `${extreme(metric.op)}(${ordered(cell, kind)})${filter}`
    const alias = `m${index}`
    metrics.set(metric.id, { expr, kind })
    outputs.push({ alias, kind, column: {
      key: metric.id, name: metric.id, kind, source: 'metric',
      columnId: field?.source === 'column' ? field.column.id : null,
    } })
    return `${expr} AS "${alias}"`
  })
  const having = query.having ? ` HAVING ${havingSql(compiler, metrics, query.having)}` : ''
  const groupBy = query.dimensions.length
    ? ` GROUP BY ${query.dimensions.map((_, index) => String(index + 1)).join(', ')}`
    : ''
  const inner = `SELECT ${[...dimensionSql, ...metricSql, 'count(*) OVER () AS "_groups"'].join(', ')}`
    + ` FROM ${quoteTdTable(catalog.table.physical)} AS "${ROW}" WHERE ${base}${groupBy}${having}`
  const byId = new Map(outputs.map((output) => [output.column.key, output]))
  const terms = [
    ...(query.order ?? []).map((order) => {
      const output = byId.get(order.by)
      if (!output) throw new Error('[team-data] compiled an order the validator did not resolve; validate first')
      return term(`"g"."${output.alias}"`, output.kind, order.dir)
    }),
    ...outputs.filter((output) => output.column.source === 'dimension')
      .map((output) => term(`"g"."${output.alias}"`, output.kind, 'asc')),
  ]
  const limit = params.add(query.take, 'integer')
  const text = [
    'SELECT ("g"."_groups")::text AS "_groups"',
    ...outputs.map((output) => `, ${wireSql(`"g"."${output.alias}"`, output.kind)} AS "${output.alias}"`),
    ` FROM (${inner}) AS "g"`,
    terms.length ? ` ORDER BY ${terms.join(', ')}` : '',
    ` LIMIT ${limit}`,
  ].join('')
  return { text, values: params.values, mode: 'aggregate', outputs, orderKinds: [] }
}

/**
 * A validated query to one statement. Every identifier in `text` is a
 * physical name from the catalog or an alias named here; every value from
 * the query is in `values`. `validateQuery` first: a field it did not
 * resolve is a programming error here, not a refusal.
 */
export const compileQuery = (query: TableQuery, catalog: TableCatalog, context: CompileQueryContext): CompiledQuery =>
  query.mode === 'records' ? compileRecords(query, catalog, context) : compileAggregate(query, catalog, context)
