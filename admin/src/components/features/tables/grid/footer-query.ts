import {
  TABLE_QUERY_LIMITS,
  type TableAggregateQuery, type TableCellValue, type TableFooterSummary, type TableMetric, type TableQuery,
} from '@nessie/schemas'
import { columnType, isDateType, isNumericType, type GridColumn } from './column-types'

// The footer's totals: one aggregate query over the rows the bar's filter and
// search leave, computed by the server and never in the browser.
// docs/plans/2026-11-17-team-databases/interface.md → "Footer"

/** What a column's footer may show: the counts for every column, the figures for numbers, the ends for dates. */
export const footerChoices = (column: GridColumn): TableFooterSummary[] => {
  const type = columnType(column)
  const counts: TableFooterSummary[] = ['none', 'filled', 'empty', 'unique']
  if (isNumericType(type)) return [...counts, 'sum', 'avg', 'min', 'max']
  if (isDateType(type)) return [...counts, 'min', 'max']
  return counts
}

/** The metric a footer choice is; `none` asks nothing. */
export const footerMetric = (id: string, field: string, summary: TableFooterSummary): TableMetric | null => {
  switch (summary) {
    case 'none': return null
    case 'filled': return { id, op: 'count', where: { kind: 'predicate', field, op: 'isNotNull' } }
    case 'empty': return { id, op: 'count', where: { kind: 'predicate', field, op: 'isNull' } }
    case 'unique': return { id, op: 'countDistinct', field }
    default: return { id, op: summary, field }
  }
}

/** A metric id the query grammar accepts, one per column in order: `f0`, `f1`… */
export const footerMetricId = (index: number): string => `f${index}`

export type FooterPlan = {
  query: TableAggregateQuery
  /** Which metric id answers which column key. */
  metricFor: Record<string, string>
}

/**
 * The one aggregate the footer asks: no grouping, one metric per column with a
 * total set, over the same filter and search as the rows. Null when no column
 * has one, or while the grid shows a summary instead of rows.
 */
export const buildFooterQuery = (
  rowsQuery: TableQuery, columns: readonly GridColumn[], footer: Readonly<Record<string, TableFooterSummary>>,
): FooterPlan | null => {
  if (rowsQuery.mode !== 'records') return null
  const metrics: TableMetric[] = []
  const metricFor: Record<string, string> = {}
  columns.forEach((column, index) => {
    const summary = footer[column.key]
    if (!summary || summary === 'none' || !footerChoices(column).includes(summary)) return
    if (metrics.length >= TABLE_QUERY_LIMITS.maxMetrics) return
    const metric = footerMetric(footerMetricId(index), column.key, summary)
    if (!metric) return
    metrics.push(metric)
    metricFor[column.key] = metric.id
  })
  if (metrics.length === 0) return null
  return {
    query: {
      version: '0', mode: 'aggregate', from: rowsQuery.from,
      ...(rowsQuery.where ? { where: rowsQuery.where } : {}),
      ...(rowsQuery.search ? { search: rowsQuery.search } : {}),
      dimensions: [], metrics, take: 1,
    },
    metricFor,
  }
}

/** Whether a footer value is a count of rows (read as a plain number) or a value of the column itself. */
export const footerIsCount = (summary: TableFooterSummary): boolean =>
  summary === 'filled' || summary === 'empty' || summary === 'unique'

/** The value answering one column, from the aggregate's single group. */
export const footerValue = (
  groups: ReadonlyArray<Record<string, TableCellValue>> | undefined, plan: FooterPlan | null, key: string,
): TableCellValue | undefined => {
  const id = plan?.metricFor[key]
  if (!id) return undefined
  return groups?.[0]?.[id]
}
