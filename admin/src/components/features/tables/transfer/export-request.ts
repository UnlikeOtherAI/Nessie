import {
  TABLE_FIXED_LIMITS, TABLE_QUERY_LIMITS,
  type TableExportRequest, type TablePredicate, type TableQuery, type TableRecordsQuery,
} from '@nessie/schemas'
import type { TableExportRowsTarget } from '../page/slot-props'

// What an export sends: the whole table, the rows the bar shows, or the rows
// a selection or a question's answer named, as Excel or CSV. The server lifts
// the page limit; a query here keeps the grid's own page size.
// docs/plans/2026-11-17-team-databases/interface.md → "7. Export"

export type ExportWhat = 'showing' | 'chosen' | 'whole'
export type ExportFormat = TableExportRequest['format']

/** Ticked rows by id: sets of 100, joined by "any of", as many as a group holds. */
export const rowIdsWhere = (ids: readonly string[]): TablePredicate => {
  const sets: TablePredicate[] = []
  for (let start = 0; start < ids.length && sets.length < TABLE_QUERY_LIMITS.maxBooleanItems;
    start += TABLE_QUERY_LIMITS.maxInValues) {
    sets.push({ kind: 'predicate', field: 'id', op: 'in',
      values: ids.slice(start, start + TABLE_QUERY_LIMITS.maxInValues) })
  }
  return sets.length === 1 ? sets[0] as TablePredicate : { kind: 'or', items: sets }
}

type RecordsParts = Pick<TableRecordsQuery, 'where' | 'search' | 'select'>
const records = (tableKey: string, parts: RecordsParts): TableRecordsQuery => ({
  version: '0', mode: 'records', from: tableKey, ...parts, take: TABLE_FIXED_LIMITS.gridPageRows,
})

/** The rows a target names, as a query on the table. */
export const targetQuery = (tableKey: string, target: TableExportRowsTarget, showing: TableQuery): TableQuery => {
  const select = showing.mode === 'records' && showing.select ? { select: showing.select } : {}
  switch (target.kind) {
    case 'ids': return records(tableKey, { where: rowIdsWhere(target.ids), ...select })
    case 'where': return records(tableKey, { where: target.where, ...(target.search ? { search: target.search } : {}),
      ...select })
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
}): TableExportRequest => {
  const { format, showing, target, tableKey, what } = input
  if (what === 'whole') return { format }
  if (what === 'chosen' && target) return { format, query: targetQuery(tableKey, target, showing) }
  return { format, query: showing }
}

/** How many rows a target names, when that is known. */
export const targetCount = (target: TableExportRowsTarget): number | null =>
  target.kind === 'ids' ? target.ids.length : target.count

/**
 * What the dialog offers under What: the rows a selection or an answer named,
 * the rows showing only while a filter, a search or a summary narrows them,
 * and the whole table. With nothing narrowed and nothing named, the whole
 * table is the only answer and the dialog asks only for the format.
 */
export const exportChoices = (input: { target: boolean; narrowed: boolean }): ExportWhat[] => [
  ...(input.target ? ['chosen' as const] : []),
  ...(input.narrowed ? ['showing' as const] : []),
  'whole',
]
