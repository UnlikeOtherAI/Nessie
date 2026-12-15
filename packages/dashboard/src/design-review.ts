/**
 * The design check.
 *
 * An agent arranging a dashboard cannot see it. This reads the large layout
 * and the widget definitions and says what a person would notice at a glance:
 * a gap in a row, a chart too short to read, a title that will be cut off.
 * Every finding names the widget by title and the correction, because its
 * reader is a model that has to act on it.
 *
 * It reads structure only — rectangles, kinds, series counts and title
 * lengths. Nothing here interprets what a title or a value means.
 */

import {
  DASHBOARD_GRID_COLUMNS,
  DashboardLayoutSchema,
  type DashboardLayout,
  type WidgetRect,
} from '@nessie/schemas'
import {
  dashboardGridHeightPx,
  listWidgetTitles,
  quoteWidgetTitle,
  readDashboardDesignWidgets,
  type DashboardDesignWidget,
} from './layout-grid.js'

export type DashboardDesignRule =
  | 'unplaced_widget'
  | 'overlap'
  | 'row_not_filled'
  | 'chart_too_short'
  | 'table_too_short'
  | 'stat_too_wide'
  | 'tables_stacked'
  | 'sparkline_hidden'
  | 'caption_hidden'
  | 'title_truncated'
  | 'too_many_series'

export type DashboardDesignFinding = {
  rule: DashboardDesignRule
  widgetId?: string
  message: string
}

const CHART_KINDS = new Set(['timeseries', 'bar', 'donut', 'scatter'])
/** Below this a chart's plot or a table's rows are too few to read. */
const READABLE_ROWS = 6
const BEST_CHART_ROWS = 8
const WIDEST_STAT_COLUMNS = 6
const STACKED_TABLES = 3
const READABLE_SERIES = 8
/** A card shorter than this drops its sparkline; one shorter than the next drops its caption. */
const SPARKLINE_ROWS = 4
const CAPTION_ROWS = 6
/**
 * How many title characters fit on a laptop's twelve-column grid: six and a
 * half a column beside the freshness mark, less the room a number card's icon
 * takes.
 */
const titleCapacity = (columns: number, iconed: boolean): number =>
  Math.floor(6.5 * columns) - (iconed ? 5 : 0)

type Placed = { widget: DashboardDesignWidget; rect: WidgetRect }

const overlaps = (a: WidgetRect, b: WidgetRect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

const span = (from: number, to: number): string => (from === to ? `${from}` : `${from}-${to}`)

/** `[3, 4, 5, 9]` → `3-5, 9`. */
const spans = (values: readonly number[]): string => {
  const parts: string[] = []
  let from = values[0]!
  values.forEach((value, index) => {
    if (values[index + 1] === value + 1) return
    parts.push(span(from, value))
    from = values[index + 1]!
  })
  return parts.join(', ')
}

type UnfilledRun = { from: number; to: number; empty: number[] }

/**
 * Walks the 12-column grid a row at a time. A run is consecutive grid rows that
 * hold a widget and leave the same columns empty, so one gap is reported once
 * however tall the widgets beside it are.
 */
const unfilledRuns = (placed: readonly Placed[]): UnfilledRun[] => {
  const columns = DASHBOARD_GRID_COLUMNS.lg
  const depth = Math.max(0, ...placed.map(({ rect }) => rect.y + rect.h))
  const runs: UnfilledRun[] = []
  let open: (UnfilledRun & { key: string }) | null = null

  for (let y = 0; y < depth; y += 1) {
    const taken = new Set<number>()
    for (const { rect } of placed) {
      if (y < rect.y || y >= rect.y + rect.h) continue
      for (let x = rect.x; x < rect.x + rect.w; x += 1) taken.add(x)
    }
    const empty = Array.from({ length: columns }, (_, x) => x).filter((x) => !taken.has(x))
    const key = taken.size === 0 || empty.length === 0 ? null : empty.join(',')
    if (open && open.key === key) {
      open.to = y
      continue
    }
    if (open) runs.push(open)
    open = key === null ? null : { from: y, to: y, empty, key }
  }
  if (open) runs.push(open)
  return runs
}

const seriesCount = (widget: DashboardDesignWidget): number | null =>
  widget.definition?.kind === 'timeseries' || widget.definition?.kind === 'bar'
    ? widget.definition.binding.series.length
    : null

/**
 * Reviews the large layout. Findings come grouped by rule, structural ones
 * first, so the block reads from "this is broken" to "this could read better".
 */
export const reviewDashboardDesign = (input: {
  layout: Pick<DashboardLayout, 'lg'>
  widgets: readonly DashboardDesignWidget[]
}): DashboardDesignFinding[] => {
  const byId = new Map(input.widgets.map((widget) => [widget.id, widget]))
  const placed: Placed[] = input.layout.lg.flatMap((rect) => {
    const widget = byId.get(rect.widgetId)
    return widget ? [{ widget, rect }] : []
  })
  const placedIds = new Set(placed.map(({ widget }) => widget.id))
  const named = (widget: DashboardDesignWidget) => quoteWidgetTitle(widget.title)
  const tall = (rect: WidgetRect) => `${rect.h} grid rows (${dashboardGridHeightPx(rect.h)} px) tall`
  const findings: DashboardDesignFinding[] = []

  for (const widget of input.widgets) {
    if (placedIds.has(widget.id)) continue
    findings.push({ rule: 'unplaced_widget', widgetId: widget.id,
      message: `${named(widget)} is not on the large layout. Place it with dashboard_widget_move rows.` })
  }

  placed.forEach((entry, index) => {
    const others = placed.slice(index + 1).filter((other) => overlaps(entry.rect, other.rect))
    if (others.length === 0) return
    findings.push({ rule: 'overlap', widgetId: entry.widget.id,
      message: `${named(entry.widget)} overlaps ${listWidgetTitles(others.map((other) => other.widget))}. `
        + 'Arrange them with dashboard_widget_move rows so each has its own space.' })
  })

  for (const run of unfilledRuns(placed)) {
    const beside = placed.filter(({ rect }) => rect.y <= run.to && run.from < rect.y + rect.h)
    findings.push({ rule: 'row_not_filled',
      message: `Grid rows y=${span(run.from, run.to)} leave columns x=${spans(run.empty)} empty beside `
        + `${listWidgetTitles(beside.map(({ widget }) => widget))}. Fill the width: widen a widget there or `
        + 'add one, as dashboard_widget_move rows does.' })
  }

  for (const { widget, rect } of placed) {
    if (!CHART_KINDS.has(widget.kind) || rect.h >= READABLE_ROWS) continue
    findings.push({ rule: 'chart_too_short', widgetId: widget.id,
      message: `${named(widget)} is ${tall(rect)}. Make the chart at least ${READABLE_ROWS} rows; `
        + `${BEST_CHART_ROWS} reads best.` })
  }

  for (const { widget, rect } of placed) {
    if (widget.kind !== 'table' || rect.h >= READABLE_ROWS) continue
    findings.push({ rule: 'table_too_short', widgetId: widget.id,
      message: `${named(widget)} is ${tall(rect)}. Make the table at least ${READABLE_ROWS} rows.` })
  }

  for (const { widget, rect } of placed) {
    if (widget.kind !== 'stat' || rect.w <= WIDEST_STAT_COLUMNS) continue
    findings.push({ rule: 'stat_too_wide', widgetId: widget.id,
      message: `${named(widget)} is ${rect.w} columns wide. Put two to four number cards side by side.` })
  }

  const fullWidthTables = placed.filter(({ widget, rect }) =>
    widget.kind === 'table' && rect.w === DASHBOARD_GRID_COLUMNS.lg)
  if (fullWidthTables.length >= STACKED_TABLES) {
    findings.push({ rule: 'tables_stacked',
      message: `${listWidgetTitles(fullWidthTables.map(({ widget }) => widget))} are ${fullWidthTables.length} `
        + 'full-width tables. Pair tables side by side or keep the most useful one.' })
  }

  // What the card silently leaves out at this size: the author set it, so the
  // author is told, rather than finding out from a person.
  for (const { widget, rect } of placed) {
    if (widget.definition?.kind !== 'stat' || !widget.definition.binding.spark || rect.h >= SPARKLINE_ROWS) continue
    findings.push({ rule: 'sparkline_hidden', widgetId: widget.id,
      message: `${named(widget)} is ${tall(rect)}, and its sparkline shows from ${SPARKLINE_ROWS} rows. `
        + `Make the card ${SPARKLINE_ROWS} rows tall.` })
  }

  for (const { widget, rect } of placed) {
    if (!widget.definition?.presentation.caption || rect.h >= CAPTION_ROWS) continue
    findings.push({ rule: 'caption_hidden', widgetId: widget.id,
      message: `${named(widget)} is ${tall(rect)}, and a caption shows from ${CAPTION_ROWS} rows. `
        + 'Move its words into the subtitle or detail, or make the widget taller.' })
  }

  for (const { widget, rect } of placed) {
    const length = widget.definition?.presentation.title.length ?? 0
    const iconed = widget.definition?.kind === 'stat' && Boolean(widget.definition.options.icon)
    if (length <= titleCapacity(rect.w, iconed)) continue
    findings.push({ rule: 'title_truncated', widgetId: widget.id,
      message: `${named(widget)} is a ${length}-character title on ${rect.w} columns and will be cut off. `
        + 'Shorten the title; put the period or scope in the subtitle.' })
  }

  for (const widget of input.widgets) {
    const series = seriesCount(widget)
    if (series === null || series <= READABLE_SERIES) continue
    findings.push({ rule: 'too_many_series', widgetId: widget.id,
      message: `${named(widget)} plots ${series} series. Keep at most ${READABLE_SERIES}, or split it into `
        + 'two charts.' })
  }

  return findings
}

/** The block a tool result ends with. */
export const renderDashboardDesignCheck = (findings: readonly DashboardDesignFinding[]): string =>
  findings.length === 0
    ? 'Design check: no findings.'
    : [
      `Design check: ${findings.length} finding${findings.length === 1 ? '' : 's'}`,
      ...findings.map((finding) => `- ${finding.rule}: ${finding.message}`),
    ].join('\n')

/**
 * The design check for a dashboard as stored. A stored layout that no longer
 * matches the contract places nothing, so every widget reads as unplaced and
 * the correction is the same: arrange it again.
 */
export const dashboardDesignCheck = (dashboard: {
  layout: unknown
  widgets: readonly { id: string; kind: string; spec: unknown }[]
}): string => {
  const layout = DashboardLayoutSchema.safeParse(dashboard.layout)
  return renderDashboardDesignCheck(reviewDashboardDesign({
    layout: layout.success ? layout.data : { lg: [] },
    widgets: readDashboardDesignWidgets(dashboard.widgets),
  }))
}
