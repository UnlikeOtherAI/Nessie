import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WidgetDefinitionSchema, type WidgetRect } from '@nessie/schemas'
import {
  dashboardDesignCheck,
  renderDashboardDesignCheck,
  reviewDashboardDesign,
  type DashboardDesignFinding,
} from '../src/design-review.js'
import type { DashboardDesignWidget } from '../src/layout-grid.js'
import { layoutDashboardRows } from '../src/layout-rows.js'

const id = (index: number): string => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const sourceId = '00000000-0000-4000-8000-0000000000aa'

const design = (index: number, spec: Record<string, unknown>): DashboardDesignWidget => {
  const definition = WidgetDefinitionSchema.parse({ schemaVersion: 1, sourceId, ...spec })
  return { id: id(index), kind: definition.kind, title: definition.presentation.title, definition }
}

const series = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ key: `series_${index}`, label: `Series ${index}` }))

const stat = (index: number, title: string) =>
  design(index, { kind: 'stat', binding: { value: 'value' }, presentation: { title } })
const trend = (index: number, title: string, count = 2, legend: 'hidden' | 'bottom' = 'hidden') =>
  design(index, { kind: 'timeseries', binding: { x: 'day', series: series(count) }, presentation: { title, legend } })
const bar = (index: number, title: string, count = 2, legend: 'hidden' | 'bottom' = 'hidden') =>
  design(index, { kind: 'bar', binding: { category: 'region', series: series(count) },
    presentation: { title, legend } })
const table = (index: number, title: string) =>
  design(index, { kind: 'table', binding: { columns: [{ key: 'name', label: 'Name' }] }, presentation: { title } })

const rect = (index: number, x: number, y: number, w: number, h: number): WidgetRect =>
  ({ widgetId: id(index), x, y, w, h })

const review = (widgets: DashboardDesignWidget[], lg: WidgetRect[]): DashboardDesignFinding[] =>
  reviewDashboardDesign({ layout: { lg }, widgets })

const only = (findings: DashboardDesignFinding[], rule: string): DashboardDesignFinding[] =>
  findings.filter((finding) => finding.rule === rule)

test('a dashboard laid out by rows has no findings', () => {
  const widgets = [stat(1, 'Revenue'), stat(2, 'Orders'), stat(3, 'Customers'), stat(4, 'Churn'),
    trend(5, 'Revenue trend'), bar(6, 'Revenue by region'), table(7, 'Largest accounts')]
  const layout = layoutDashboardRows([
    { widgetIds: [id(1), id(2), id(3), id(4)] },
    { widgetIds: [id(5)] },
    { widgetIds: [id(6), id(7)] },
  ], widgets)

  const findings = reviewDashboardDesign({ layout, widgets })
  assert.deepEqual(findings, [])
  assert.equal(renderDashboardDesignCheck(findings), 'Design check: no findings.')
})

test('unplaced_widget names a widget with no large rect', () => {
  const findings = review([stat(1, 'Revenue'), trend(2, 'Revenue trend')], [rect(2, 0, 0, 12, 8)])
  assert.deepEqual(findings, [{ rule: 'unplaced_widget', widgetId: id(1),
    message: '"Revenue" is not on the large layout. Place it with dashboard_widget_move rows.' }])
})

test('overlap reports each widget once with everything it covers', () => {
  const widgets = [trend(1, 'Revenue trend'), bar(2, 'Revenue by region'), table(3, 'Largest accounts')]
  const findings = only(
    review(widgets, [rect(1, 0, 0, 8, 8), rect(2, 6, 4, 6, 8), rect(3, 0, 6, 12, 10)]), 'overlap')
  assert.deepEqual(findings, [
    { rule: 'overlap', widgetId: id(1), message: '"Revenue trend" overlaps "Revenue by region" and '
      + '"Largest accounts". Arrange them with dashboard_widget_move rows so each has its own space.' },
    { rule: 'overlap', widgetId: id(2), message: '"Revenue by region" overlaps "Largest accounts". '
      + 'Arrange them with dashboard_widget_move rows so each has its own space.' },
  ])
  // Edges that only touch are not an overlap.
  assert.deepEqual(only(review(widgets, [rect(1, 0, 0, 6, 8), rect(2, 6, 0, 6, 8), rect(3, 0, 8, 12, 10)]),
    'overlap'), [])
})

test('row_not_filled reports each gap once, with its grid rows and empty columns', () => {
  const widgets = [stat(1, 'Revenue'), stat(2, 'Orders'), stat(3, 'Customers'), trend(4, 'Revenue trend')]
  const findings = only(review(widgets,
    [rect(1, 0, 0, 3, 4), rect(2, 3, 0, 3, 4), rect(3, 6, 0, 3, 4), rect(4, 0, 4, 8, 8)]), 'row_not_filled')
  assert.deepEqual(findings.map((finding) => finding.message), [
    'Grid rows y=0-3 leave columns x=9-11 empty beside "Revenue", "Orders" and "Customers". '
      + 'Fill the width: widen a widget there or add one, as dashboard_widget_move rows does.',
    'Grid rows y=4-11 leave columns x=8-11 empty beside "Revenue trend". '
      + 'Fill the width: widen a widget there or add one, as dashboard_widget_move rows does.',
  ])
  assert.ok(findings.every((finding) => finding.widgetId === undefined))
})

test('row_not_filled splits a run where the empty columns change and skips empty grid rows', () => {
  const widgets = [stat(1, 'Revenue'), trend(2, 'Revenue trend'), table(3, 'Largest accounts')]
  const findings = only(review(widgets,
    // A short card beside a taller chart, then two empty grid rows, then a full-width table.
    [rect(1, 0, 0, 6, 4), rect(2, 6, 0, 3, 8), rect(3, 0, 10, 12, 10)]), 'row_not_filled')
  assert.deepEqual(findings.map((finding) => finding.message.split(' beside ')[0]), [
    'Grid rows y=0-3 leave columns x=9-11 empty',
    'Grid rows y=4-7 leave columns x=0-5, 9-11 empty',
  ])
})

test('chart_too_short and table_too_short give the height in rows and px', () => {
  const widgets = [trend(1, 'Revenue trend'), bar(2, 'Revenue by region'), table(3, 'Largest accounts'),
    table(4, 'Open invoices')]
  const findings = review(widgets,
    [rect(1, 0, 0, 6, 5), rect(2, 6, 0, 6, 5), rect(3, 0, 5, 6, 5), rect(4, 6, 5, 6, 5)])
  assert.deepEqual(findings, [
    { rule: 'chart_too_short', widgetId: id(1),
      message: '"Revenue trend" is 5 grid rows (208 px) tall. Make the chart at least 6 rows; 8 reads best.' },
    { rule: 'chart_too_short', widgetId: id(2),
      message: '"Revenue by region" is 5 grid rows (208 px) tall. Make the chart at least 6 rows; 8 reads best.' },
    { rule: 'table_too_short', widgetId: id(3),
      message: '"Largest accounts" is 5 grid rows (208 px) tall. Make the table at least 6 rows.' },
    { rule: 'table_too_short', widgetId: id(4),
      message: '"Open invoices" is 5 grid rows (208 px) tall. Make the table at least 6 rows.' },
  ])
  assert.deepEqual(review(widgets,
    [rect(1, 0, 0, 6, 6), rect(2, 6, 0, 6, 6), rect(3, 0, 6, 6, 6), rect(4, 6, 6, 6, 6)]), [])
})

test('stat_too_wide fires above six columns', () => {
  const widgets = [stat(1, 'Revenue'), stat(2, 'Orders')]
  assert.deepEqual(review(widgets, [rect(1, 0, 0, 12, 4), rect(2, 0, 4, 12, 4)]).map((finding) => finding.message), [
    '"Revenue" is 12 columns wide. Put two to four number cards side by side.',
    '"Orders" is 12 columns wide. Put two to four number cards side by side.',
  ])
  assert.deepEqual(review(widgets, [rect(1, 0, 0, 6, 4), rect(2, 6, 0, 6, 4)]), [])
})

test('tables_stacked fires once for three full-width tables', () => {
  const widgets = [table(1, 'Accounts'), table(2, 'Invoices'), table(3, 'Tickets')]
  assert.deepEqual(review(widgets, [rect(1, 0, 0, 12, 10), rect(2, 0, 10, 12, 10), rect(3, 0, 20, 12, 10)]), [
    { rule: 'tables_stacked', message: '"Accounts", "Invoices" and "Tickets" are 3 full-width tables. '
      + 'Pair tables side by side or keep the most useful one.' },
  ])
  // Two stacked tables, or a third that is paired, are fine.
  assert.deepEqual(only(review([...widgets, table(4, 'Notes')],
    [rect(1, 0, 0, 12, 10), rect(2, 0, 10, 12, 10), rect(3, 0, 20, 6, 10), rect(4, 6, 20, 6, 10)]),
  'tables_stacked'), [])
})

test('a single series is never told about its legend, because one is never drawn', () => {
  const lg = [rect(1, 0, 0, 6, 8), rect(2, 6, 0, 6, 8)]
  assert.deepEqual(review([trend(1, 'Revenue trend', 1, 'bottom'), bar(2, 'Revenue by region', 1, 'bottom')], lg), [])
})

test('sparkline_hidden fires for a number card too short to draw the sparkline it binds', () => {
  const sparked = (index: number, title: string) => design(index, {
    kind: 'stat', binding: { value: 'value', spark: 'value' }, presentation: { title },
  })
  const lg = [rect(1, 0, 0, 3, 3), rect(2, 3, 0, 3, 4), rect(3, 6, 0, 6, 3)]
  const findings = review([sparked(1, 'Revenue'), sparked(2, 'Orders'), stat(3, 'Customers')], lg)
  assert.deepEqual(only(findings, 'sparkline_hidden'), [
    { rule: 'sparkline_hidden', widgetId: id(1), message: '"Revenue" is 3 grid rows (120 px) tall, and its '
      + 'sparkline shows from 4 rows. Make the card 4 rows tall.' },
  ])
})

test('caption_hidden fires for a caption on a widget too short to show it', () => {
  const captioned = (index: number, kind: 'stat' | 'table', title: string) => design(index, {
    kind, presentation: { title, caption: 'All regions, billed and unbilled.' },
    binding: kind === 'stat' ? { value: 'value' } : { columns: [{ key: 'name', label: 'Name' }] },
  })
  const lg = [rect(1, 0, 0, 6, 4), rect(2, 6, 0, 6, 4), rect(3, 0, 4, 12, 6)]
  const widgets = [captioned(1, 'stat', 'Revenue'), stat(2, 'Orders'), captioned(3, 'table', 'Accounts')]
  assert.deepEqual(review(widgets, lg), [
    { rule: 'caption_hidden', widgetId: id(1), message: '"Revenue" is 4 grid rows (164 px) tall, and a caption '
      + 'shows from 6 rows. Move its words into the subtitle or detail, or make the widget taller.' },
  ])
})

test('title_truncated fires past six and a half characters a column, and sooner beside an icon', () => {
  const fits = 'x'.repeat(19)
  const cut = 'Monthly recurring revenue by plan'
  assert.equal(cut.length, 33)
  const lg = [rect(1, 0, 0, 3, 4), rect(2, 3, 0, 3, 4), rect(3, 6, 0, 6, 4)]
  assert.deepEqual(review([stat(1, cut), stat(2, fits), stat(3, cut)], lg), [
    { rule: 'title_truncated', widgetId: id(1), message: '"Monthly recurring revenue by plan" is a '
      + '33-character title on 3 columns and will be cut off. Shorten the title; put the period or scope in '
      + 'the subtitle.' },
  ])

  // An icon takes the room of five characters: 19 fit on three columns, 14 beside an icon.
  const iconed = (index: number, title: string) => design(index, {
    kind: 'stat', binding: { value: 'value' }, options: { icon: 'server' }, presentation: { title },
  })
  const pair = [rect(1, 0, 0, 3, 4), rect(2, 3, 0, 3, 4)]
  const beside = only(review([iconed(1, 'Releases with errors'), iconed(2, 'Releases')], pair), 'title_truncated')
  assert.deepEqual(beside.map((finding) => finding.widgetId), [id(1)])
  assert.deepEqual(only(review([stat(1, 'Releases with err'), stat(2, 'Releases')], pair), 'title_truncated'), [])
})

test('too_many_series fires above eight', () => {
  const lg = [rect(1, 0, 0, 6, 8), rect(2, 6, 0, 6, 8)]
  assert.deepEqual(review([trend(1, 'Signups by channel', 9, 'bottom'), bar(2, 'Signups by plan', 8, 'bottom')], lg), [
    { rule: 'too_many_series', widgetId: id(1),
      message: '"Signups by channel" plots 9 series. Keep at most 8, or split it into two charts.' },
  ])
})

test('the block counts its findings and gives one line each', () => {
  assert.equal(renderDashboardDesignCheck([{ rule: 'overlap', message: 'One.' }]),
    'Design check: 1 finding\n- overlap: One.')
  assert.equal(renderDashboardDesignCheck([
    { rule: 'overlap', message: 'One.' }, { rule: 'stat_too_wide', widgetId: id(1), message: 'Two.' },
  ]), 'Design check: 2 findings\n- overlap: One.\n- stat_too_wide: Two.')
})

test('a long title is quoted and shortened in a finding', () => {
  const title = `${'Quarterly revenue '.repeat(6)}end`
  const [finding] = review([stat(1, title)], [])
  assert.equal(finding!.message,
    `${JSON.stringify(`${title.slice(0, 59)}…`)} is not on the large layout. Place it with dashboard_widget_move rows.`)
})

test('the stored dashboard check reads specs and layout as untrusted rows', () => {
  const revenue = stat(1, 'Revenue')
  const stored = [
    { id: id(1), kind: 'stat', spec: revenue.definition },
    // A spec that no longer matches the contract keeps its place under its kind.
    { id: id(2), kind: 'timeseries', spec: { kind: 'timeseries', legacy: true } },
  ]
  assert.equal(dashboardDesignCheck({
    layout: { lg: [rect(1, 0, 0, 6, 4), rect(2, 6, 0, 6, 4)], md: [], sm: [] },
    widgets: stored,
  }), 'Design check: 1 finding\n- chart_too_short: "timeseries" is 4 grid rows (164 px) tall. '
    + 'Make the chart at least 6 rows; 8 reads best.')

  // A layout that fails the contract places nothing.
  assert.equal(dashboardDesignCheck({ layout: { lg: 'broken' }, widgets: stored }), [
    'Design check: 2 findings',
    '- unplaced_widget: "Revenue" is not on the large layout. Place it with dashboard_widget_move rows.',
    '- unplaced_widget: "timeseries" is not on the large layout. Place it with dashboard_widget_move rows.',
  ].join('\n'))
})
