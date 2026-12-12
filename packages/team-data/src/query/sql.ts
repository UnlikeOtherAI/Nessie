import type { TableCellValue, TableColumnKind, TableScalar } from '@nessie/schemas'

import { quoteIdent } from '../identifiers.js'

// The pieces every statement the compiler writes is made of. Identifiers come
// only from physical names (quoted by `quoteIdent`) and from the aliases this
// file names; every value is a numbered parameter with an explicit cast.
// docs/plans/2026-11-17-team-databases/storage.md → "Inside a team database"

/** The Postgres type behind each kind (storage.md, the kind table). */
export const PG_TYPE: Record<TableColumnKind, string> = {
  text: 'text',
  integer: 'bigint',
  decimal: 'numeric',
  boolean: 'boolean',
  date: 'date',
  instant: 'timestamptz',
  enum: 'text',
}

/** Text orders by ICU root collation, the same in a sort, a range and a cursor. */
export const ICU = 'COLLATE "und-x-icu"'
/** The row id breaks every tie, in plain byte order. */
export const BYTES = 'COLLATE "C"'

/** Numbered parameters, starting where the caller's own statement leaves off. */
export class SqlParams {
  readonly values: unknown[] = []
  private readonly first: number
  private readonly shared = new Map<string, string>()

  constructor(first = 1) {
    if (!Number.isInteger(first) || first < 1) throw new Error('[team-data] parameters are numbered from 1')
    this.first = first
  }

  /** `$n::type`: one value, bound. The cast is a type name from this package, never from a query. */
  add(value: unknown, type: string): string {
    this.values.push(value)
    return `$${this.first + this.values.length - 1}::${type}`
  }

  /** The same placeholder for every use of one value, such as the anchor or the time zone. */
  once(name: string, value: unknown, type: string): string {
    const existing = this.shared.get(name)
    if (existing) return existing
    const placeholder = this.add(value, type)
    this.shared.set(name, placeholder)
    return placeholder
  }
}

/** `"alias"."physical"`: a column of a row the statement reads. */
export const columnRef = (alias: string, physical: string): string => `${quoteIdent(alias)}.${quoteIdent(physical)}`

/** A query value as the driver sends it: text NFC like the stored cells, numbers as exact text. */
export const bindScalar = (kind: TableColumnKind, value: TableScalar): string | boolean => {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return String(value)
  return kind === 'text' ? value.normalize('NFC') : value
}

export const isOrderedAsText = (kind: TableColumnKind): boolean => kind === 'text' || kind === 'enum'

/** How a sort, a range and a cursor see a value of this kind. */
export const ordered = (expr: string, kind: TableColumnKind): string =>
  isOrderedAsText(kind) ? `${expr} ${ICU}` : expr

/** An expression that reads a cell as the text its wire value is decoded from. */
export const wireSql = (expr: string, kind: TableColumnKind): string => {
  switch (kind) {
    case 'text': case 'enum': case 'boolean': return expr
    case 'integer': case 'decimal': return `(${expr})::text`
    case 'date': return `to_char(${expr}, 'YYYY-MM-DD')`
    case 'instant': return `to_char((${expr}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
  }
}

/** `2026-11-17T09:30:00.250000Z` → `2026-11-17T09:30:00.25Z`; whole seconds lose the fraction. */
const trimInstant = (text: string): string =>
  text.replace(/\.(\d*?)0+Z$/, (_, kept: string) => (kept ? `.${kept}Z` : 'Z'))

/** A cell's wire value from what `wireSql` read. `null` is an empty cell in every kind. */
export const decodeWire = (kind: TableColumnKind, raw: unknown): TableCellValue => {
  if (raw === null || raw === undefined) return null
  switch (kind) {
    case 'boolean':
      if (typeof raw !== 'boolean') throw new Error('[team-data] a yes/no cell did not read as a boolean')
      return raw
    case 'integer': {
      const value = Number(raw)
      if (!Number.isSafeInteger(value)) throw new Error('[team-data] a whole-number cell is outside the safe range')
      return value
    }
    case 'instant': return trimInstant(String(raw))
    default: return String(raw)
  }
}
