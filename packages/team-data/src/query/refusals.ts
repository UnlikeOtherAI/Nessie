import type { TableColumnKind, TableRefusal, TableRefusalCode, TableScalar } from '@nessie/schemas'

import { TeamDataRefusalError } from '../errors.js'

// The query validator's refusals: the one shape every surface shares, with a
// JSON pointer to the offending part and, where there is a choice, what is
// allowed instead.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Refusals"

export type Path = readonly (string | number)[]

/** RFC 6901: `/where/items/0/field`, with `~` and `/` escaped. */
export const pointer = (path: Path): string =>
  path.map((segment) => `/${String(segment).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('')

const ALTERNATIVES_MAX = 400

export const refusal = (
  code: TableRefusalCode,
  path: Path,
  message: string,
  alternatives?: readonly string[],
): TableRefusal => ({
  code,
  path: pointer(path),
  message,
  ...(alternatives ? { alternatives: alternatives.slice(0, ALTERNATIVES_MAX) } : {}),
})

/** Refusals in one order whatever order the checks ran in: by pointer, then by code, then by message. */
export const sortRefusals = (refusals: TableRefusal[]): TableRefusal[] =>
  [...refusals].sort((a, b) => compare(a.path, b.path) || compare(a.code, b.code) || compare(a.message, b.message))

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** A query that failed validation, carrying every refusal; `refusal` is the first. */
export class TableQueryRefusedError extends TeamDataRefusalError {
  readonly refusals: readonly TableRefusal[]

  constructor(refusals: readonly TableRefusal[]) {
    const [first] = refusals
    if (!first) throw new Error('[team-data] a refused query needs at least one refusal')
    super(first)
    this.name = 'TableQueryRefusedError'
    this.refusals = refusals
  }
}

const KIND_WORDS: Record<TableColumnKind, string> = {
  text: 'text',
  integer: 'a whole number',
  decimal: 'a number',
  boolean: 'true or false',
  date: 'a date written YYYY-MM-DD',
  instant: 'a date and time written like 2026-11-17T09:30:00Z',
  enum: 'one of the choice codes',
}

export const kindWords = (kind: TableColumnKind): string => KIND_WORDS[kind]

const DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/

export const isCalendarDate = (value: string): boolean => {
  const match = DATE.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** Whether a query value is one a cell of this kind can hold. Enum codes are checked separately. */
export const valueSuitsKind = (kind: TableColumnKind, value: TableScalar): boolean => {
  switch (kind) {
    case 'text': case 'enum': return typeof value === 'string'
    case 'integer': return typeof value === 'number' && Number.isSafeInteger(value)
    case 'decimal': return (typeof value === 'number' && Number.isFinite(value))
      || (typeof value === 'string' && DECIMAL.test(value))
    case 'boolean': return typeof value === 'boolean'
    case 'date': return typeof value === 'string' && isCalendarDate(value)
    case 'instant': return typeof value === 'string' && INSTANT.test(value) && isCalendarDate(value.slice(0, 10))
      && !Number.isNaN(Date.parse(value))
  }
}
