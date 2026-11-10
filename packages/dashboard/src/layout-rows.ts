/**
 * Layout by rows.
 *
 * An author names the rows, top to bottom, and the widgets in each, left to
 * right. The widths, the positions and the two smaller breakpoints follow, so
 * a row always fills the width and its widgets line up — which grid
 * coordinates written blind do not.
 *
 * The result is an ordinary `DashboardLayout`. It is saved through the same
 * `set_layout` operation as a drag, so `validateLayout`, widget locks and the
 * revision claim still decide whether it lands.
 */

import {
  DASHBOARD_GRID_COLUMNS,
  DASHBOARD_WIDGET_SIZES,
  DashboardLayoutSchema,
  type DashboardLayout,
  type WidgetRect,
} from '@nessie/schemas'
import {
  DASHBOARD_DEFAULT_WIDGET_HEIGHTS,
  quoteWidgetTitle,
  type DashboardLayoutWidget,
} from './layout-grid.js'
import { DashboardServiceError } from './services/dashboard-errors.js'

export type DashboardLayoutRow = {
  /** Left to right. */
  widgetIds: readonly string[]
  /** Columns each widget takes of the 12, left to right. Omitted: equal shares. */
  widths?: readonly number[]
  /** Grid rows. Omitted: the tallest default among the row's kinds. */
  height?: number
}

/** Every refusal says which widget and what to send instead. */
const refuse = (message: string): never => {
  throw new DashboardServiceError(400, 'DASHBOARD_LAYOUT_ROWS_INVALID', message)
}

type Line = { cells: { widgetId: string; w: number }[]; height: number }

/** Lines stack top to bottom with no gap; cells run left to right. */
const stack = (lines: readonly Line[]): WidgetRect[] => {
  const rects: WidgetRect[] = []
  let y = 0
  for (const line of lines) {
    let x = 0
    for (const cell of line.cells) {
      rects.push({ widgetId: cell.widgetId, x, y, w: cell.w, h: line.height })
      x += cell.w
    }
    y += line.height
  }
  return rects
}

const resolveRows = (
  rows: readonly DashboardLayoutRow[],
  widgets: readonly DashboardLayoutWidget[],
): DashboardLayoutWidget[][] => {
  const byId = new Map(widgets.map((widget) => [widget.id, widget]))
  const placed = new Set<string>()
  const resolved = rows.map((row, index) => {
    if (row.widgetIds.length === 0) {
      refuse(`Row ${index + 1} has no widgets. Remove it, or list the widgets it holds.`)
    }
    return row.widgetIds.map((id) => {
      const widget = byId.get(id)
        ?? refuse(`Row ${index + 1} names widget ${id}, which is not on this dashboard. `
          + 'Use the widget IDs from dashboard_read.')
      if (placed.has(id)) {
        refuse(`${quoteWidgetTitle(widget.title)} is in the rows more than once. Put each widget in one row.`)
      }
      placed.add(id)
      return widget
    })
  })
  const missing = widgets.filter((widget) => !placed.has(widget.id))
  if (missing.length > 0) {
    const named = missing.map((widget) => `${quoteWidgetTitle(widget.title)} (${widget.id})`).join(', ')
    refuse(`Rows must place every widget, and ${named} ${missing.length === 1 ? 'is' : 'are'} in none. `
      + `Add ${missing.length === 1 ? 'it' : 'them'} to a row.`)
  }
  return resolved
}

/**
 * The row's own widths when it gives them — a trend beside a breakdown is
 * 8 and 4 — and otherwise equal shares of the 12 columns, the leftmost widgets
 * taking what is left over. Either way the row fills the width.
 */
const largeWidths = (
  row: DashboardLayoutRow,
  rowWidgets: readonly DashboardLayoutWidget[],
  rowNumber: number,
): number[] => {
  const columns = DASHBOARD_GRID_COLUMNS.lg
  const share = Math.floor(columns / rowWidgets.length)
  const spare = columns % rowWidgets.length
  const given = row.widths
  if (given && (given.length !== rowWidgets.length || given.some((width) => !Number.isInteger(width))
    || given.reduce((sum, width) => sum + width, 0) !== columns)) {
    refuse(`Row ${rowNumber} widths must give a whole number of columns for each of its ${rowWidgets.length} `
      + `widget${rowWidgets.length === 1 ? '' : 's'} and add up to ${columns}. Leave widths out for equal shares.`)
  }
  const widths = given ? [...given] : rowWidgets.map((_, index) => share + (index < spare ? 1 : 0))

  rowWidgets.forEach((widget, index) => {
    const size = DASHBOARD_WIDGET_SIZES[widget.kind]
    const width = widths[index]!
    if (given && (width < size.minW || width > size.maxW)) {
      refuse(`Row ${rowNumber} gives ${quoteWidgetTitle(widget.title)} ${width} of ${columns} columns; a `
        + `${widget.kind} widget takes ${size.minW} to ${size.maxW}. Change this row's widths.`)
    }
    if (width < size.minW) {
      const widest = Math.max(...rowWidgets.map((entry) => DASHBOARD_WIDGET_SIZES[entry.kind].minW))
      refuse(`Row ${rowNumber} has ${rowWidgets.length} widgets, which leaves ${quoteWidgetTitle(widget.title)} `
        + `${width} of ${columns} columns; a ${widget.kind} widget needs at least ${size.minW}. `
        + `Put at most ${Math.floor(columns / widest)} widgets in this row and move the rest to another row.`)
    }
    if (width > size.maxW) {
      refuse(`${quoteWidgetTitle(widget.title)} would be ${width} of ${columns} columns wide in row ${rowNumber}; `
        + `a ${widget.kind} widget is at most ${size.maxW}. Pair it with another widget in the same row.`)
    }
  })
  return widths
}

const rowHeight = (
  row: DashboardLayoutRow,
  rowWidgets: readonly DashboardLayoutWidget[],
  rowNumber: number,
): number => {
  const sizes = rowWidgets.map((widget) => DASHBOARD_WIDGET_SIZES[widget.kind])
  // The band every widget in the row accepts.
  const ceiling = Math.min(...sizes.map((size) => size.maxH))
  const floor = Math.max(...sizes.map((size) => size.minH))
  const height = row.height
    ?? Math.min(Math.max(...rowWidgets.map((widget) => DASHBOARD_DEFAULT_WIDGET_HEIGHTS[widget.kind])), ceiling)

  if (!Number.isInteger(height)) {
    refuse(`Row ${rowNumber} height must be a whole number of grid rows.`)
  }
  const unfit = rowWidgets.find((widget) => {
    const size = DASHBOARD_WIDGET_SIZES[widget.kind]
    return height < size.minH || height > size.maxH
  })
  if (unfit) {
    const size = DASHBOARD_WIDGET_SIZES[unfit.kind]
    refuse(`Row ${rowNumber} height ${height} does not fit ${quoteWidgetTitle(unfit.title)}: a ${unfit.kind} `
      + `widget is ${size.minH} to ${size.maxH} grid rows tall. Give this row a height from ${floor} to `
      + `${ceiling}, or leave height out.`)
  }
  return height
}

/**
 * Two widgets a line on the medium grid. A widget left alone on its line takes
 * the full width, or as much of it as its kind allows.
 */
const mediumLines = (rowWidgets: readonly DashboardLayoutWidget[], height: number): Line[] => {
  const columns = DASHBOARD_GRID_COLUMNS.md
  const lines: Line[] = []
  for (let index = 0; index < rowWidgets.length; index += 2) {
    const pair = rowWidgets.slice(index, index + 2)
    lines.push({
      height,
      cells: pair.map((widget) => ({
        widgetId: widget.id,
        w: pair.length === 2 ? columns / 2 : Math.min(columns, DASHBOARD_WIDGET_SIZES[widget.kind].maxW),
      })),
    })
  }
  return lines
}

/**
 * Turns ordered rows into a complete layout for all three breakpoints.
 *
 * Refuses rather than squashing: an unknown, repeated or unplaced widget, a
 * row that would make a widget narrower or wider than its kind allows, and a
 * height outside a row widget's limits each throw a
 * `DashboardServiceError` whose message names the widget and the correction.
 */
export const layoutDashboardRows = (
  rows: readonly DashboardLayoutRow[],
  widgets: readonly DashboardLayoutWidget[],
): DashboardLayout => {
  const large: Line[] = []
  const medium: Line[] = []
  const small: Line[] = []

  resolveRows(rows, widgets).forEach((rowWidgets, index) => {
    const widths = largeWidths(rows[index]!, rowWidgets, index + 1)
    const height = rowHeight(rows[index]!, rowWidgets, index + 1)
    large.push({ height, cells: rowWidgets.map((widget, cell) => ({ widgetId: widget.id, w: widths[cell]! })) })
    medium.push(...mediumLines(rowWidgets, height))
    small.push(...rowWidgets.map((widget) => ({
      height,
      cells: [{ widgetId: widget.id, w: DASHBOARD_GRID_COLUMNS.sm }],
    })))
  })

  const layout: DashboardLayout = { lg: stack(large), md: stack(medium), sm: stack(small) }
  // Widths and heights are bounded above; only the stacked depth is not.
  if (!DashboardLayoutSchema.safeParse(layout).success) {
    refuse('These rows make a dashboard taller than the grid holds. Use fewer rows or lower heights.')
  }
  return layout
}
