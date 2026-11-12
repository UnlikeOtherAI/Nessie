/** Shared display semantics. Raw datasets enter here only on the server or in UI fixtures. */
import { z } from 'zod'
import type { DashboardDataset, WidgetDefinition } from './dashboards.js'

export const DASHBOARD_SERIES_COLORS = 8
export const DashboardResultMetaSchema = z.object({
  kind: z.enum(['stat', 'timeseries', 'bar', 'donut', 'gauge', 'scatter', 'table', 'status']),
  delta: z.number().nullable().optional(),
  trend: z.array(z.number()).optional(),
  state: z.enum(['ok', 'warning', 'failing', 'unknown']).optional(),
  other: z.number().optional(),
  totalRows: z.number().int().nonnegative().optional(),
  columnMax: z.record(z.string(), z.number()).optional(),
}).strict()
export type DashboardResultDataset = DashboardDataset & { result?: z.infer<typeof DashboardResultMetaSchema> }
type Row = DashboardDataset['rows'][number]

export const aggregateCategories = (dataset: DashboardDataset, categoryKey: string, valueKeys: string[]) => {
  const grouped = new Map<string, Record<string, number | string>>()
  for (const row of dataset.rows) {
    const category = String(row[categoryKey] ?? '—')
    const bucket = grouped.get(category) ?? { [categoryKey]: category }
    for (const key of valueKeys) {
      if (typeof row[key] === 'number') bucket[key] = Number(bucket[key] ?? 0) + row[key]
    }
    grouped.set(category, bucket)
  }
  return [...grouped.values()]
}

export const sortCategories = (rows: Record<string, number | string>[], category: string,
  value: string, sort: 'value_desc' | 'value_asc' | 'category' | 'source') => {
  if (sort === 'source') return rows
  return [...rows].sort((a, b) => sort === 'category'
    ? String(a[category] ?? '').localeCompare(String(b[category] ?? ''))
    : sort === 'value_asc' ? Number(a[value] ?? 0) - Number(b[value] ?? 0)
      : Number(b[value] ?? 0) - Number(a[value] ?? 0))
}

const pick = (row: Row, keys: string[]): Row => Object.fromEntries(
  [...new Set(keys)].map((key) => [key, row[key] ?? null]),
)
const numeric = (value: unknown): number | null => typeof value === 'number' ? value : null

/** The same destination rule applies before publication and when an anchor is rendered. */
export const dashboardTableLink = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null
    return url.href
  } catch { return null }
}

/** Always recompute: callers cannot smuggle a precomputed result through a source dataset. */
export const projectDashboardResult = (widget: WidgetDefinition, dataset: DashboardDataset): DashboardResultDataset => {
  let rows: Row[] = []
  let keys: string[] = []
  const result: z.infer<typeof DashboardResultMetaSchema> = { kind: widget.kind }
  const last = dataset.rows.at(-1) ?? {}
  switch (widget.kind) {
    case 'stat': {
      const value = numeric(last[widget.binding.value])
      const previous = numeric(widget.binding.compareTo ? last[widget.binding.compareTo] : null)
      result.delta = value !== null && previous !== null && previous !== 0
        ? (value - previous) / Math.abs(previous) : null
      result.trend = widget.binding.spark ? dataset.rows.flatMap((row) => {
        const cell = row[widget.binding.spark!]
        return typeof cell === 'number' ? [cell] : []
      }) : []
      keys = [widget.binding.value]
      rows = dataset.rows.length ? [{ [widget.binding.value]: value }] : []
      break
    }
    case 'status': {
      const raw = last[widget.binding.state]
      result.state = raw === null || raw === undefined ? 'unknown' : widget.binding.stateMap[String(raw)] ?? 'unknown'
      keys = widget.binding.since ? [widget.binding.since] : []
      rows = dataset.rows.length ? [pick(last, keys)] : []
      break
    }
    case 'gauge':
      keys = [widget.binding.value, widget.binding.target]
      rows = dataset.rows.length ? [Object.fromEntries(keys.map((key) => [key, numeric(last[key])]))] : []
      break
    case 'timeseries':
      keys = [widget.binding.x, ...widget.binding.series.map((series) => series.key)]
      rows = dataset.rows.map((row) => pick(row, keys))
      break
    case 'scatter':
      keys = [widget.binding.x, widget.binding.y, ...(widget.binding.label ? [widget.binding.label] : [])]
      rows = dataset.rows.filter((row) => typeof row[widget.binding.x] === 'number'
        && typeof row[widget.binding.y] === 'number').map((row) => pick(row, keys))
      break
    case 'bar': {
      const values = widget.binding.series.map((series) => series.key)
      keys = [widget.binding.category, ...values]
      rows = sortCategories(aggregateCategories(dataset, widget.binding.category, values),
        widget.binding.category, values[0]!, widget.binding.sort).slice(0, widget.binding.limit)
      break
    }
    case 'donut': {
      keys = [widget.binding.category, widget.binding.value]
      const ranked = sortCategories(aggregateCategories(dataset, widget.binding.category, [widget.binding.value]),
        widget.binding.category, widget.binding.value, widget.binding.sort)
        .filter((row) => Number(row[widget.binding.value] ?? 0) > 0).slice(0, widget.binding.limit)
      rows = ranked.length > DASHBOARD_SERIES_COLORS ? ranked.slice(0, DASHBOARD_SERIES_COLORS - 1) : ranked
      result.other = ranked.slice(rows.length).reduce((sum, row) => sum + Number(row[widget.binding.value] ?? 0), 0)
      break
    }
    case 'table': {
      const binding = widget.binding
      const sorted = [...dataset.rows]
      if (binding.sort) {
        const { key, direction } = binding.sort
        sorted.sort((a, b) => {
          const left = a[key], right = b[key]
          const order = typeof left === 'number' && typeof right === 'number' ? left - right
            : String(left ?? '').localeCompare(String(right ?? ''))
          return direction === 'asc' ? order : -order
        })
      }
      keys = binding.columns.flatMap((column) => [column.key, ...(column.linkTo ? [column.linkTo] : [])])
      result.totalRows = sorted.length
      result.columnMax = Object.fromEntries(binding.columns.filter((column) => column.display === 'bar')
        .map((column) => [column.key, sorted.reduce((max, row) =>
          typeof row[column.key] === 'number' ? Math.max(max, row[column.key] as number) : max, 0)]))
      rows = sorted.slice(0, binding.maxRows).map((row) => {
        const selected = pick(row, keys)
        for (const key of keys.filter((key) => !binding.columns.some((column) => column.key === key))) {
          const visibleLink = binding.columns.some((column) => column.linkTo === key
            && row[column.key] !== null && row[column.key] !== undefined
            && (typeof row[column.key] !== 'string' || String(row[column.key]).trim().length > 0))
          selected[key] = visibleLink ? dashboardTableLink(row[key]) : null
        }
        return selected
      })
      break
    }
  }
  // Column labels and unused schema entries are source metadata, not displayed results.
  const columns = dataset.columns.filter((column) => keys.includes(column.key))
    .map((column) => ({ key: column.key, label: column.key, type: column.type, nullable: true }))
  return { schemaVersion: dataset.schemaVersion, fetchedAt: dataset.fetchedAt, columns, rows, result }
}

/** UI fixtures and server projections use the same computation; never recompute an already published result. */
export const dashboardResultForView = (widget: WidgetDefinition, dataset: DashboardResultDataset) =>
  dataset.result?.kind === widget.kind ? dataset : projectDashboardResult(widget, dataset)
