import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DashboardWidgetKind } from '@nessie/schemas'
import {
  DASHBOARD_DEFAULT_WIDGET_HEIGHTS,
  dashboardGridHeightPx,
  type DashboardLayoutWidget,
} from '../src/layout-grid.js'
import { layoutDashboardRows, type DashboardLayoutRow } from '../src/layout-rows.js'
import { DashboardServiceError } from '../src/services/dashboard-errors.js'
import { validateLayout } from '../src/services/dashboards.js'

const id = (index: number): string => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`

const widget = (index: number, kind: DashboardWidgetKind, title: string): DashboardLayoutWidget =>
  ({ id: id(index), kind, title })

const stats = (count: number): DashboardLayoutWidget[] =>
  Array.from({ length: count }, (_, index) => widget(index + 1, 'stat', `Card ${index + 1}`))

const refusal = (rows: DashboardLayoutRow[], widgets: DashboardLayoutWidget[]): string => {
  try {
    layoutDashboardRows(rows, widgets)
  } catch (error) {
    assert.ok(error instanceof DashboardServiceError)
    assert.equal(error.code, 'DASHBOARD_LAYOUT_ROWS_INVALID')
    return error.message
  }
  return assert.fail('expected the rows to be refused')
}

/** Every layout this produces must be one the service accepts. */
const valid = (rows: DashboardLayoutRow[], widgets: DashboardLayoutWidget[]) => {
  const layout = layoutDashboardRows(rows, widgets)
  validateLayout(layout, new Map(widgets.map((entry) => [entry.id, entry.kind])))
  return layout
}

test('grid heights are 44 px a row less the last gap', () => {
  assert.deepEqual([3, 4, 6, 8, 10].map(dashboardGridHeightPx), [120, 164, 252, 340, 428])
})

test('a row shares the 12 columns equally and rows stack without gaps', () => {
  const widgets = [
    ...stats(4),
    widget(5, 'timeseries', 'Revenue trend'),
    widget(6, 'bar', 'Revenue by region'),
    widget(7, 'table', 'Largest accounts'),
  ]
  const layout = valid([
    { widgetIds: [id(1), id(2), id(3), id(4)] },
    { widgetIds: [id(5)] },
    { widgetIds: [id(6), id(7)] },
  ], widgets)

  assert.deepEqual(layout.lg, [
    { widgetId: id(1), x: 0, y: 0, w: 3, h: 4 },
    { widgetId: id(2), x: 3, y: 0, w: 3, h: 4 },
    { widgetId: id(3), x: 6, y: 0, w: 3, h: 4 },
    { widgetId: id(4), x: 9, y: 0, w: 3, h: 4 },
    { widgetId: id(5), x: 0, y: 4, w: 12, h: 8 },
    // The row takes its tallest default: a table's 10 over a bar's 8.
    { widgetId: id(6), x: 0, y: 12, w: 6, h: 10 },
    { widgetId: id(7), x: 6, y: 12, w: 6, h: 10 },
  ])
})

test('three widgets take four columns each', () => {
  const layout = valid([{ widgetIds: [id(1), id(2), id(3)] }], stats(3))
  assert.deepEqual(layout.lg.map((rect) => [rect.x, rect.w]), [[0, 4], [4, 4], [8, 4]])
})

test('a row too crowded for its widest kind says how many widgets fit', () => {
  // Four widgets get 3 columns each, and a chart needs 4.
  const widgets = [...stats(3), widget(4, 'timeseries', 'Revenue trend')]
  assert.equal(refusal([{ widgetIds: widgets.map((entry) => entry.id) }], widgets),
    'Row 1 has 4 widgets, which leaves "Revenue trend" 3 of 12 columns; a timeseries widget needs at '
    + 'least 4. Put at most 3 widgets in this row and move the rest to another row.')
})

test('when 12 does not divide evenly the leftmost widgets take the spare column', () => {
  // Five cards split 3, 3, 2, 2, 2: the first card short of its minimum is the third.
  const message = refusal([{ widgetIds: stats(5).map((entry) => entry.id) }], stats(5))
  assert.equal(message, 'Row 1 has 5 widgets, which leaves "Card 3" 2 of 12 columns; a stat widget needs at '
    + 'least 3. Put at most 4 widgets in this row and move the rest to another row.')
})

test('a given height applies to the whole row; a default is capped at the smallest maximum', () => {
  const widgets = [widget(1, 'stat', 'Revenue'), widget(2, 'timeseries', 'Revenue trend'),
    widget(3, 'status', 'API health'), widget(4, 'bar', 'Errors by service')]
  const layout = valid([
    { widgetIds: [id(1), id(2)], height: 6 },
    { widgetIds: [id(3), id(4)] },
  ], widgets)
  // The second row has no height: a bar defaults to 8, and a status card is at most 6 rows tall.
  assert.equal(DASHBOARD_DEFAULT_WIDGET_HEIGHTS.bar, 8)
  assert.deepEqual(layout.lg.map((rect) => [rect.y, rect.h]), [[0, 6], [0, 6], [6, 6], [6, 6]])
})

test('an unknown, repeated or missing widget is refused by name', () => {
  const widgets = [widget(1, 'stat', 'Revenue'), widget(2, 'stat', 'Orders')]

  assert.equal(refusal([{ widgetIds: [id(1), id(2), id(9)] }], widgets),
    `Row 1 names widget ${id(9)}, which is not on this dashboard. Use the widget IDs from dashboard_read.`)
  assert.equal(refusal([{ widgetIds: [id(1), id(2)] }, { widgetIds: [id(1)] }], widgets),
    '"Revenue" is in the rows more than once. Put each widget in one row.')
  assert.equal(refusal([{ widgetIds: [id(1)] }], widgets),
    `Rows must place every widget, and "Orders" (${id(2)}) is in none. Add it to a row.`)
  assert.equal(refusal([], widgets),
    `Rows must place every widget, and "Revenue" (${id(1)}), "Orders" (${id(2)}) are in none. Add them to a row.`)
  assert.equal(refusal([{ widgetIds: [id(1), id(2)] }, { widgetIds: [] }], widgets),
    'Row 2 has no widgets. Remove it, or list the widgets it holds.')
})

test('a widget that would be wider than its kind allows is refused with the pairing fix', () => {
  const widgets = [widget(1, 'donut', 'Plan mix'), widget(2, 'gauge', 'Quota used')]
  assert.equal(refusal([{ widgetIds: [id(1)] }, { widgetIds: [id(2)] }], widgets),
    '"Plan mix" would be 12 of 12 columns wide in row 1; a donut widget is at most 8. '
    + 'Pair it with another widget in the same row.')
  assert.match(refusal([{ widgetIds: [id(2)] }, { widgetIds: [id(1)] }], widgets),
    /^"Quota used" would be 12 of 12 columns wide in row 1; a gauge widget is at most 6\./)
  // Paired, both fit.
  assert.deepEqual(valid([{ widgetIds: [id(1), id(2)] }], widgets).lg.map((rect) => rect.w), [6, 6])
})

test('a height outside a row widget\'s limits is refused with the band that fits', () => {
  const widgets = [widget(1, 'stat', 'Revenue'), widget(2, 'timeseries', 'Revenue trend')]
  assert.equal(refusal([{ widgetIds: [id(1), id(2)], height: 4 }], widgets),
    'Row 1 height 4 does not fit "Revenue trend": a timeseries widget is 5 to 20 grid rows tall. '
    + 'Give this row a height from 5 to 8, or leave height out.')
  assert.match(refusal([{ widgetIds: [id(1), id(2)], height: 9 }], widgets),
    /^Row 1 height 9 does not fit "Revenue": a stat widget is 3 to 8 grid rows tall\./)
  assert.equal(refusal([{ widgetIds: [id(1), id(2)], height: 5.5 }], widgets),
    'Row 1 height must be a whole number of grid rows.')
})

test('rows deeper than the grid are refused', () => {
  const tables = Array.from({ length: 20 }, (_, index) => widget(index + 1, 'table', `Table ${index + 1}`))
  assert.equal(
    refusal(tables.map((entry) => ({ widgetIds: [entry.id], height: 30 })), tables),
    'These rows make a dashboard taller than the grid holds. Use fewer rows or lower heights.',
  )
})

test('medium splits one or two widgets across 8 columns and wraps three or more two a line', () => {
  const widgets = [
    widget(1, 'timeseries', 'Revenue trend'),
    widget(2, 'bar', 'Revenue by region'), widget(3, 'table', 'Largest accounts'),
    widget(4, 'stat', 'Revenue'), widget(5, 'stat', 'Orders'), widget(6, 'gauge', 'Quota used'),
    widget(7, 'stat', 'A'), widget(8, 'stat', 'B'), widget(9, 'stat', 'C'), widget(10, 'stat', 'D'),
  ]
  const layout = valid([
    { widgetIds: [id(1)] },
    { widgetIds: [id(2), id(3)] },
    { widgetIds: [id(4), id(5), id(6)], height: 5 },
    { widgetIds: [id(7), id(8), id(9), id(10)] },
  ], widgets)

  assert.deepEqual(layout.md, [
    { widgetId: id(1), x: 0, y: 0, w: 8, h: 8 },
    { widgetId: id(2), x: 0, y: 8, w: 4, h: 10 },
    { widgetId: id(3), x: 4, y: 8, w: 4, h: 10 },
    { widgetId: id(4), x: 0, y: 18, w: 4, h: 5 },
    { widgetId: id(5), x: 4, y: 18, w: 4, h: 5 },
    // Left alone on its line, a gauge takes its own maximum of 6, not all 8.
    { widgetId: id(6), x: 0, y: 23, w: 6, h: 5 },
    { widgetId: id(7), x: 0, y: 28, w: 4, h: 4 },
    { widgetId: id(8), x: 4, y: 28, w: 4, h: 4 },
    { widgetId: id(9), x: 0, y: 32, w: 4, h: 4 },
    { widgetId: id(10), x: 4, y: 32, w: 4, h: 4 },
  ])
})

test('small puts every widget on its own line at 4 columns and keeps the row height', () => {
  const widgets = [widget(1, 'stat', 'Revenue'), widget(2, 'stat', 'Orders'), widget(3, 'table', 'Accounts')]
  const layout = valid([{ widgetIds: [id(1), id(2)] }, { widgetIds: [id(3)], height: 12 }], widgets)
  assert.deepEqual(layout.sm, [
    { widgetId: id(1), x: 0, y: 0, w: 4, h: 4 },
    { widgetId: id(2), x: 0, y: 4, w: 4, h: 4 },
    { widgetId: id(3), x: 0, y: 8, w: 4, h: 12 },
  ])
})

test('an empty dashboard has an empty layout', () => {
  assert.deepEqual(layoutDashboardRows([], []), { lg: [], md: [], sm: [] })
})

test('a row can give its widths, and the smaller grids still pair and stack', () => {
  const widgets = [widget(1, 'timeseries', 'Crashes per day'), widget(2, 'bar', 'Errors by project')]
  const layout = valid([{ widgetIds: [id(1), id(2)], widths: [8, 4] }], widgets)
  assert.deepEqual(layout.lg, [
    { widgetId: id(1), x: 0, y: 0, w: 8, h: 8 },
    { widgetId: id(2), x: 8, y: 0, w: 4, h: 8 },
  ])
  assert.deepEqual(layout.md.map((rect) => [rect.x, rect.w]), [[0, 4], [4, 4]])
  assert.deepEqual(layout.sm.map((rect) => [rect.y, rect.w]), [[0, 4], [8, 4]])
})

test('given widths are refused when they do not fill the row or do not fit a widget', () => {
  const widgets = [widget(1, 'timeseries', 'Crashes per day'), widget(2, 'bar', 'Errors by project')]
  const unfilled = 'Row 1 widths must give a whole number of columns for each of its 2 widgets and add up to 12. '
    + 'Leave widths out for equal shares.'
  assert.equal(refusal([{ widgetIds: [id(1), id(2)], widths: [8, 3] }], widgets), unfilled)
  assert.equal(refusal([{ widgetIds: [id(1), id(2)], widths: [12] }], widgets), unfilled)
  assert.equal(refusal([{ widgetIds: [id(1), id(2)], widths: [9, 3] }], widgets),
    'Row 1 gives "Errors by project" 3 of 12 columns; a bar widget takes 4 to 12. Change this row\'s widths.')
})
