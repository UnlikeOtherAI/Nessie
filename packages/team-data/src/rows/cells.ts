import type { TableCellValue, TableColumnKind } from '@nessie/schemas'

import { quoteIdent } from '../identifiers.js'

// How each kind is stored, written and read back. The SQL here is constant
// per kind; values always travel as bound parameters.
// docs/plans/2026-11-17-team-databases/storage.md → the kind/type table

const PG_TYPES: Record<TableColumnKind, string> = {
  text: 'text',
  integer: 'bigint',
  decimal: 'numeric',
  boolean: 'boolean',
  date: 'date',
  instant: 'timestamptz',
  enum: 'text',
}

/** The Postgres type a kind is stored as. */
export const pgTypeOf = (kind: TableColumnKind): string => PG_TYPES[kind]

/** `$n::type`: a bound parameter as the column's own type. */
export const castParam = (index: number, kind: TableColumnKind): string => `$${index}::${PG_TYPES[kind]}`

/** Kinds stored as text, where an empty string would be an empty cell. */
export const isTextStored = (kind: TableColumnKind): boolean => kind === 'text' || kind === 'enum'

/**
 * A column in a SELECT list, aliased to its physical name. A date is read as
 * text so the driver never turns it into a local midnight.
 */
export const selectCell = (column: { physical: string; kind: TableColumnKind }): string => {
  const ref = quoteIdent(column.physical)
  return column.kind === 'date' ? `${ref}::text AS ${ref}` : ref
}

const isoInstant = (value: Date): string => value.toISOString().replace('.000Z', 'Z')

/** A stored value as the wire carries it: a decimal as a string, an instant in UTC. */
export const cellFromDb = (kind: TableColumnKind, raw: unknown): TableCellValue => {
  if (raw === null || raw === undefined) return null
  switch (kind) {
    case 'integer': return Number(raw)
    case 'boolean': return raw === true
    case 'instant': return isoInstant(raw instanceof Date ? raw : new Date(String(raw)))
    default: return String(raw)
  }
}

/** The wire value of every named column of one database row, by column key. */
export const rowValues = (
  columns: readonly { key: string; physical: string; kind: TableColumnKind }[],
  record: Record<string, unknown>,
): Record<string, TableCellValue> =>
  Object.fromEntries(columns.map((column) => [column.key, cellFromDb(column.kind, record[column.physical])]))
