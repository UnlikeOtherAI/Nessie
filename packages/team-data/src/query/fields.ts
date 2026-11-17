import { TABLE_RESERVED_KEYS, isTableReservedKey, type TableColumnKind, type TableReservedKey } from '@nessie/schemas'

import type { TableCatalog, TableCatalogColumn } from '../types.js'

// What a field key in a query names: one of the table's live columns, or one
// of the reserved keys every row carries. Nothing else resolves.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "The query document"

/** The physical row columns behind the reserved keys (storage.md → "Inside a team database"). */
const RESERVED_FIELDS: Record<TableReservedKey, { physical: string; kind: TableColumnKind; name: string }> = {
  id: { physical: 'id', kind: 'text', name: 'ID' },
  created_at: { physical: '_created_at', kind: 'instant', name: 'Created' },
  updated_at: { physical: '_updated_at', kind: 'instant', name: 'Updated' },
  created_by: { physical: '_created_by', kind: 'text', name: 'Created by' },
  updated_by: { physical: '_updated_by', kind: 'text', name: 'Updated by' },
}

export type ResolvedField =
  | { source: 'column'; key: string; kind: TableColumnKind; physical: string; column: TableCatalogColumn }
  | { source: 'reserved'; key: TableReservedKey; kind: TableColumnKind; physical: string; name: string }

export const resolveField = (catalog: TableCatalog, key: string): ResolvedField | null => {
  const column = catalog.columns.find((candidate) => candidate.key === key)
  if (column) return { source: 'column', key, kind: column.kind, physical: column.physical, column }
  if (isTableReservedKey(key)) return { source: 'reserved', key, ...RESERVED_FIELDS[key] }
  return null
}

/** Every key a field may name, in the order a refusal lists them: the columns in order, then the reserved keys. */
export const fieldKeys = (catalog: TableCatalog): string[] =>
  [...orderedColumns(catalog).map((column) => column.key), ...TABLE_RESERVED_KEYS]

/** The live columns in their display order; ties keep the catalog's order. */
export const orderedColumns = (catalog: TableCatalog): TableCatalogColumn[] =>
  catalog.columns.map((column, index) => ({ column, index }))
    .sort((a, b) => a.column.position - b.column.position || a.index - b.index)
    .map(({ column }) => column)

/** The columns `search` looks in: every live text column. */
export const searchColumns = (catalog: TableCatalog): TableCatalogColumn[] =>
  orderedColumns(catalog).filter((column) => column.kind === 'text')

export const isTextLike = (kind: TableColumnKind): boolean => kind === 'text' || kind === 'enum'
export const isNumeric = (kind: TableColumnKind): boolean => kind === 'integer' || kind === 'decimal'
export const isTemporal = (kind: TableColumnKind): boolean => kind === 'date' || kind === 'instant'

/** A tree node that is a leaf, told apart by `kind`, which both trees' leaves share. */
export const isLeaf = <L extends { kind: 'predicate' }>(
  node: L | { kind: 'and' | 'or'; items: unknown[] } | { kind: 'not'; item: unknown },
): node is L => node.kind === 'predicate'
