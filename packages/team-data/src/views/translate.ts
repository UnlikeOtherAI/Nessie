import {
  isTableReservedKey,
  type TableFieldPredicate,
  type TableHaving,
  type TableHavingLeaf,
  type TableMetric,
  type TablePredicate,
  type TableQuery,
  type TableViewLayout,
} from '@nessie/schemas'

import { isLeaf } from '../query/fields.js'
import { pointer, type Path } from '../query/refusals.js'
import { dimensionId } from '../query/validate.js'
import type { TableCatalog } from '../types.js'

// A saved view names columns and tables by id, so renaming a column or a
// table never breaks it; it is translated to keys when served. A view that
// names a column that has since been removed (or a table the reader may not
// read) is served with that part dropped, and each dropped part is named.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Saved views"

/** A part of a stored view that could not be served: its JSON pointer in the stored query, and what it named. */
export type TableViewDroppedPart = { path: string; ref: string }

const ID_PREFIX = '#'
const idRef = (id: string): string => `${ID_PREFIX}${id}`
const refId = (ref: string): string | null => (ref.startsWith(ID_PREFIX) ? ref.slice(ID_PREFIX.length) : null)

/** How one direction maps a reference: `null` means it no longer resolves and the part is dropped. */
type Direction = {
  field: (ref: string) => string | null
  table: (ref: string) => { ref: string; catalog: TableCatalog } | null
  column: (other: TableCatalog, ref: string) => string | null
}

const keyToId = (catalog: TableCatalog, key: string): string | null => {
  if (isTableReservedKey(key)) return key
  const column = catalog.columns.find((candidate) => candidate.key === key)
  return column ? idRef(column.id) : null
}

const idToKey = (catalog: TableCatalog, ref: string): string | null => {
  if (isTableReservedKey(ref)) return ref
  const id = refId(ref)
  return catalog.columns.find((column) => column.id === id)?.key ?? null
}

const tables = (catalog: TableCatalog, others: readonly TableCatalog[]): TableCatalog[] =>
  [catalog, ...others.filter((other) => other.table.id !== catalog.table.id)]

const toStored = (catalog: TableCatalog, others: readonly TableCatalog[]): Direction => ({
  field: (key) => keyToId(catalog, key),
  table: (key) => {
    const found = tables(catalog, others).find((candidate) => candidate.table.key === key)
    return found ? { ref: idRef(found.table.id), catalog: found } : null
  },
  column: keyToId,
})

const toServed = (catalog: TableCatalog, others: readonly TableCatalog[]): Direction => ({
  field: (ref) => idToKey(catalog, ref),
  table: (ref) => {
    const id = refId(ref)
    const found = tables(catalog, others).find((candidate) => candidate.table.id === id)
    return found ? { ref: found.table.key, catalog: found } : null
  },
  column: idToKey,
})

type Walk = { direction: Direction; dropped: TableViewDroppedPart[] }

const drop = (walk: Walk, path: Path, ref: string): null => {
  walk.dropped.push({ path: pointer(path), ref })
  return null
}

/** `drop`, for a list being rebuilt with `flatMap`. */
const dropItem = (walk: Walk, path: Path, ref: string): [] => {
  drop(walk, path, ref)
  return []
}

const mapLeaf = (walk: Walk, leaf: TableFieldPredicate, path: Path): TableFieldPredicate | null => {
  const field = walk.direction.field(leaf.field)
  if (field === null) return drop(walk, [...path, 'field'], leaf.field)
  if (leaf.op !== 'inTable' && leaf.op !== 'notInTable') return { ...leaf, field }
  const table = walk.direction.table(leaf.table)
  if (!table) return drop(walk, [...path, 'table'], leaf.table)
  const column = walk.direction.column(table.catalog, leaf.column)
  if (column === null) return drop(walk, [...path, 'column'], leaf.column)
  return { ...leaf, field, table: table.ref, column }
}

const mapPredicate = (walk: Walk, predicate: TablePredicate, path: Path): TablePredicate | null => {
  if (isLeaf<TableFieldPredicate>(predicate)) return mapLeaf(walk, predicate, path)
  if (predicate.kind === 'not') {
    const item = mapPredicate(walk, predicate.item, [...path, 'item'])
    return item ? { kind: 'not', item } : null
  }
  const items = predicate.items.map((item, index) => mapPredicate(walk, item, [...path, 'items', index]))
    .filter((item): item is TablePredicate => item !== null)
  return items.length ? { kind: predicate.kind, items } : null
}

const keepHaving = (having: TableHaving, metrics: ReadonlySet<string>): TableHaving | null => {
  if (isLeaf<TableHavingLeaf>(having)) return metrics.has(having.metric) ? having : null
  if (having.kind === 'not') {
    const item = keepHaving(having.item, metrics)
    return item ? { kind: 'not', item } : null
  }
  const items = having.items.map((item) => keepHaving(item, metrics))
    .filter((item): item is TableHaving => item !== null)
  return items.length ? { kind: having.kind, items } : null
}

const mapQuery = (walk: Walk, query: TableQuery, from: string): TableQuery => {
  const where = query.where ? mapPredicate(walk, query.where, ['where']) : null
  const common = { version: query.version, from, ...(where ? { where } : {}),
    ...(query.search ? { search: query.search } : {}), take: query.take }
  if (query.mode === 'records') {
    const select = (query.select ?? []).flatMap((ref, index) => {
      const mapped = walk.direction.field(ref)
      return mapped === null ? dropItem(walk, ['select', index], ref) : [mapped]
    })
    const order = (query.order ?? []).flatMap((item, index) => {
      const by = walk.direction.field(item.by)
      return by === null ? dropItem(walk, ['order', index, 'by'], item.by) : [{ ...item, by }]
    })
    return { ...common, mode: 'records', ...(select.length ? { select } : {}), ...(order.length ? { order } : {}) }
  }
  const dimensions = query.dimensions.flatMap((dimension, index) => {
    const field = walk.direction.field(dimension.field)
    if (field === null) return dropItem(walk, ['dimensions', index, 'field'], dimension.field)
    return [{ ...dimension, field, id: dimensionId(dimension) }]
  })
  const metrics: TableMetric[] = query.metrics.flatMap((metric, index) => {
    const path: Path = ['metrics', index]
    let mapped: TableMetric
    if (metric.op === 'count') mapped = { id: metric.id, op: 'count' }
    else {
      const field = walk.direction.field(metric.field)
      if (field === null) return dropItem(walk, [...path, 'field'], metric.field)
      mapped = { id: metric.id, op: metric.op, field }
    }
    const filter = metric.where ? mapPredicate(walk, metric.where, [...path, 'where']) : null
    return [filter ? { ...mapped, where: filter } : mapped]
  })
  const outputs = new Set([...dimensions.map((dimension) => dimension.id), ...metrics.map((metric) => metric.id)])
  if (!metrics.length) {
    let id = 'count'
    for (let suffix = 1; outputs.has(id); suffix += 1) id = `count_${suffix}`
    metrics.push({ id, op: 'count' })
    outputs.add(id)
  }
  const having = query.having ? keepHaving(query.having, new Set(metrics.map((metric) => metric.id))) : null
  const order = (query.order ?? []).filter((item) => outputs.has(item.by))
  return { ...common, mode: 'aggregate', dimensions, metrics, ...(having ? { having } : {}),
    ...(order.length ? { order } : {}) }
}

/** A validated query, as stored: columns and tables by id, every dimension with its id, no cursor. */
export const storedViewQuery = (
  query: TableQuery, catalog: TableCatalog, others: readonly TableCatalog[],
): TableQuery => {
  const walk: Walk = { direction: toStored(catalog, others), dropped: [] }
  const stored = mapQuery(walk, query, idRef(catalog.table.id))
  if (walk.dropped.length) throw new Error('[team-data] stored a view query the validator did not resolve')
  return stored
}

/** A stored query, served by key, with the parts that no longer resolve dropped and named. */
export const servedViewQuery = (
  stored: TableQuery, catalog: TableCatalog, others: readonly TableCatalog[],
): { query: TableQuery; dropped: TableViewDroppedPart[] } => {
  const walk: Walk = { direction: toServed(catalog, others), dropped: [] }
  return { query: mapQuery(walk, stored, catalog.table.key), dropped: walk.dropped }
}

const mapLayout = (layout: TableViewLayout, map: (ref: string) => string | null): TableViewLayout => {
  const entries = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(
    Object.entries(record).flatMap(([ref, value]) => {
      const mapped = map(ref)
      return mapped === null ? [] : [[mapped, value] as const]
    }))
  return {
    hiddenColumns: layout.hiddenColumns.flatMap((ref) => {
      const mapped = map(ref)
      return mapped === null ? [] : [mapped]
    }),
    widths: entries(layout.widths),
    footer: entries(layout.footer),
  }
}

/** A layout by column id; a key that names no live column is left out. */
export const storedViewLayout = (layout: TableViewLayout, catalog: TableCatalog): TableViewLayout =>
  mapLayout(layout, (key) => keyToId(catalog, key))

/** A stored layout by key; a removed column's width, summary or hiding is left out. */
export const servedViewLayout = (layout: TableViewLayout, catalog: TableCatalog): TableViewLayout =>
  mapLayout(layout, (ref) => idToKey(catalog, ref))
