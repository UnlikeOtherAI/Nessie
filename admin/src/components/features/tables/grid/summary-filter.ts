import type { TableCellValue, TableDimension, TablePredicate, TableScalar } from '@nessie/schemas'

// Clicking a summary's group opens the rows of that group: one condition per
// grouping column, added to whatever the filter already holds.
// docs/plans/2026-11-17-team-databases/interface.md → "Summarise"

/** The key a dimension's value is answered under. */
export const dimensionId = (dimension: TableDimension): string => dimension.id ?? dimension.field

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** The first day after the bucket that starts on `day` (`YYYY-MM-DD`). */
export const nextBucketDay = (day: string, grain: 'day' | 'week' | 'month' | 'year'): string | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(day)
  if (!match) return null
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  if (grain === 'day') date.setUTCDate(date.getUTCDate() + 1)
  if (grain === 'week') date.setUTCDate(date.getUTCDate() + 7)
  if (grain === 'month') date.setUTCMonth(date.getUTCMonth() + 1)
  if (grain === 'year') date.setUTCFullYear(date.getUTCFullYear() + 1)
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

/** A bound for an instant column: the day at midnight UTC, the way a bucket's start is answered. */
const asBound = (day: string, instant: boolean): string => instant ? `${day}T00:00:00Z` : day

/** The condition one group's value sets on its dimension; null when the value cannot be compared. */
const dimensionPredicate = (
  dimension: TableDimension, value: TableCellValue | undefined, instantFields: ReadonlySet<string>,
): TablePredicate | null => {
  const field = dimension.field
  if (value === null || value === undefined) return { kind: 'predicate', field, op: 'isNull' }
  if (dimension.kind === 'field') return { kind: 'predicate', field, op: 'eq', value: value as TableScalar }
  const start = String(value).slice(0, 10)
  const end = nextBucketDay(start, dimension.grain)
  if (!end) return null
  const instant = instantFields.has(field)
  return { kind: 'and', items: [
    { kind: 'predicate', field, op: 'gte', value: asBound(start, instant) },
    { kind: 'predicate', field, op: 'lt', value: asBound(end, instant) },
  ] }
}

/**
 * The filter that shows one group's rows: the existing filter and one
 * condition per grouping column. A group whose value cannot be compared
 * answers null, and the grid keeps showing the summary.
 */
export const groupFilter = (input: {
  where: TablePredicate | null
  dimensions: readonly TableDimension[]
  group: Record<string, TableCellValue>
  /** Grouping columns that hold a date and time rather than a date. */
  instantFields?: ReadonlySet<string>
}): TablePredicate | null => {
  const conditions: TablePredicate[] = []
  for (const dimension of input.dimensions) {
    const value = input.group[dimensionId(dimension)]
    const condition = dimensionPredicate(dimension, value, input.instantFields ?? new Set())
    if (!condition) return null
    conditions.push(condition)
  }
  const base = input.where
    ? input.where.kind === 'and' ? input.where.items : [input.where]
    : []
  const items = [...base, ...conditions]
  if (items.length === 0) return input.where
  return items.length === 1 ? items[0] as TablePredicate : { kind: 'and', items }
}
