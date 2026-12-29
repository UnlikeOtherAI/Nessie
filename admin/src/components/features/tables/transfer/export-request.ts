import {
  TABLE_FIXED_LIMITS, TABLE_QUERY_LIMITS, TableQuerySchema,
  type TableExportRequest, type TablePredicate, type TableQuery, type TableRecordsQuery,
} from '@nessie/schemas'
import type { TableExportRowsTarget } from '../page/slot-props'

// What an export sends: the whole table, the rows the bar shows, or the rows
// a selection or a question's answer named, as Excel or CSV. The server lifts
// the page limit; a query here keeps the grid's own page size.
// docs/plans/2026-11-17-team-databases/interface.md → "7. Export"

export type ExportWhat = 'showing' | 'chosen' | 'whole'
export type ExportFormat = TableExportRequest['format']

/** Group the IDs without truncation. Each nested group replaces 16 terms with one. */
export const rowIdsWhere = (ids: readonly string[]): TablePredicate | null => {
  const { maxBooleanItems, maxInValues, maxPredicateNodes } = TABLE_QUERY_LIMITS
  const leaves = Math.ceil(ids.length / maxInValues)
  const groups = Math.max(0, Math.ceil((leaves - maxBooleanItems) / (maxBooleanItems - 1)))
  if (!leaves || leaves + groups + 1 > maxPredicateNodes) return null
  const sets: TablePredicate[] = []
  for (let start = 0; start < ids.length; start += maxInValues) {
    sets.push({ kind: 'predicate', field: 'id', op: 'in', values: ids.slice(start, start + maxInValues) })
  }
  if (sets.length === 1) return sets[0]!
  const nested = Array.from({ length: groups }, (): TablePredicate => ({
    kind: 'or', items: sets.splice(0, maxBooleanItems),
  }))
  return { kind: 'or', items: [...nested, ...sets] }
}

type RecordsParts = Pick<TableRecordsQuery, 'where' | 'search' | 'select' | 'order'>
const records = (tableKey: string, parts: RecordsParts): TableRecordsQuery => ({
  version: '0', mode: 'records', from: tableKey, ...parts, take: TABLE_FIXED_LIMITS.gridPageRows,
})

/** The rows a target names, as a query on the table. */
const targetQuery = (tableKey: string, target: TableExportRowsTarget, showing: TableQuery): TableQuery | null => {
  const layout = showing.mode === 'records' ? {
    ...(showing.select ? { select: showing.select } : {}),
    ...(showing.order ? { order: showing.order } : {}),
  } : {}
  switch (target.kind) {
    case 'ids': {
      const where = rowIdsWhere(target.ids)
      if (!where) return null
      const query = records(tableKey, { where, ...layout })
      // Long IDs can hit the document byte limit before the predicate limit.
      return TableQuerySchema.safeParse(query).success ? query : null
    }
    case 'where': return records(tableKey, { where: target.where, ...(target.search ? { search: target.search } : {}),
      ...layout })
    case 'query': {
      // A counted answer exports the rows it counted, not the one-line count.
      if (target.query.mode === 'records') return target.query
      const { search, where } = target.query
      return records(tableKey, { ...(where ? { where } : {}), ...(search ? { search } : {}) })
    }
  }
}

export const exportRequest = (input: {
  what: ExportWhat
  format: ExportFormat
  tableKey: string
  showing: TableQuery
  target: TableExportRowsTarget | null
}): TableExportRequest | null => {
  const { format, showing, target, tableKey, what } = input
  if (what === 'whole') return { format }
  if (what === 'chosen') {
    const query = target && targetQuery(tableKey, target, showing)
    return query ? { format, query } : null
  }
  return { format, query: showing }
}

/** How many rows a target names, when that is known. */
export const targetCount = (target: TableExportRowsTarget): number | null =>
  target.kind === 'ids' ? target.ids.length : target.count

/**
 * What the dialog offers under What: the rows a selection or an answer named,
 * the current view when it changes the file, and the whole table. With
 * the default view and no target the dialog asks only for the format.
 */
export const exportChoices = (input: { target: boolean; offersViewExport: boolean }): ExportWhat[] => [
  ...(input.target ? ['chosen' as const] : []),
  ...(input.offersViewExport ? ['showing' as const] : []),
  'whole',
]
