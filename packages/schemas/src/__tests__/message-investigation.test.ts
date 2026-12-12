import assert from 'node:assert/strict'
import test from 'node:test'
import type { DashboardWidgetProjection } from '../dashboards.js'
import { chartIntervalOptions, chartPeriods, selectedChartInterval, InvestigationSelectionSchema } from '../message-investigation.js'

test('chart selection includes only the plotted series at an unambiguous period', () => {
  const projection = { state: 'fresh', definition: { kind: 'timeseries', binding: {
    x: 'month', series: [{ key: 'total', label: 'Total' }],
  } }, dataset: { rows: [
    { month: 'May', total: 40, notes: 'other data' }, { month: 'June', total: 32 },
    { month: 'June', total: 18 }, { month: 'July', total: null },
  ] } } as unknown as DashboardWidgetProjection
  assert.deepEqual(chartPeriods(projection), [{ period: 'May', index: 0, values: [{ label: 'Total', value: 40 }] }])
  assert.deepEqual(chartPeriods({ ...projection, state: 'denied' }), [])
})

test('the send contract rejects client-supplied evidence and a missing source id', () => {
  const selection = { kind: 'search', messageId: '00000000-0000-4000-8000-000000000001',
    url: 'https://example.com', query: 'weather', page: 2 }
  assert.equal(InvestigationSelectionSchema.safeParse(selection).success, true)
  assert.equal(InvestigationSelectionSchema.safeParse({ ...selection, snippet: 'unverified' }).success, false)
  assert.equal(InvestigationSelectionSchema.safeParse({ ...selection, messageId: '' }).success, false)
})

test('a chart range stops at a missing period or the seven-period limit', () => {
  const points = Array.from({ length: 10 }, (_, index) => ({ period: index, index, values: [{ label: 'Total', value: index }] }))
  assert.equal(chartIntervalOptions(points, 1).length, 7)
  assert.deepEqual(chartIntervalOptions(points.filter(row => row.index !== 3), 1).map(row => row.period), [1, 2])
  assert.deepEqual(chartIntervalOptions(points, 'missing'), [])
})

test('quoting an interval requires the displayed dataset and excludes every other row and column', () => {
  const projection = { state: 'fresh', widgetId: 'widget', definition: {
    kind: 'timeseries', presentation: { title: 'Sales' },
    binding: { x: 'month', series: [{ key: 'total', label: 'Sales' }] },
  }, dataset: { fetchedAt: 'revision', rows: [
    { month: 'April', total: 8 }, { month: 'May', total: 10, privateNote: 'not plotted' },
    { month: 'June', total: 12 }, { month: 'July', total: 9 },
  ] } } as unknown as DashboardWidgetProjection
  const selection = { kind: 'chart' as const, messageId: 'message', embedId: 'embed',
    fetchedAt: 'revision', period: 'May', endPeriod: 'June' }
  assert.deepEqual(selectedChartInterval(projection, selection), {
    widgetId: 'widget', title: 'Sales', periods: [
      { period: 'May', values: [{ label: 'Sales', value: 10 }] },
      { period: 'June', values: [{ label: 'Sales', value: 12 }] },
    ],
  })
  assert.equal(selectedChartInterval(projection, { ...selection, fetchedAt: 'old' }), null)
  assert.equal(selectedChartInterval(projection, { ...selection, endPeriod: 'August' }), null)
})
