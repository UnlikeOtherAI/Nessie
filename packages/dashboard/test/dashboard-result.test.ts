import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { WidgetDefinitionSchema, DashboardWidgetProjectionSchema, projectDashboardResult,
  dashboardResultForView, type DashboardDataset } from '@nessie/schemas'
import { buildWidgetProjection } from '../src/services/dashboard-widgets.js'

const sourceId = randomUUID()
const widget = (kind: string, binding: unknown) => WidgetDefinitionSchema.parse({
  schemaVersion: 1, sourceId, kind, binding, presentation: { title: 'Published result' },
})
const data: DashboardDataset = {
  schemaVersion: 1, fetchedAt: '2026-11-12T00:00:00Z',
  columns: ['category', 'value', 'previous', 'target', 'hidden', 'link', 'state', 'since', 'x'].map(key => ({
    key, label: `PRIVATE_COLUMN_${key}`, type: ['value', 'previous', 'target', 'x'].includes(key) ? 'number' : 'string',
    nullable: true,
  })),
  rows: [
    { category: 'A', value: 10, previous: 8, target: 40, hidden: 'SECRET', link: 'https://example.org/a',
      state: 'PRIVATE_RAW_STATE', since: '2026-11-11', x: 1 },
    { category: 'A', value: 20, previous: 10, target: 40, hidden: 'SECRET', link: 'https://example.org/b',
      state: 'PRIVATE_RAW_STATE', since: '2026-11-12', x: 2 },
    { category: 'B', value: 15, previous: 10, target: 30, hidden: 'SECRET', link: 'https://example.org/c',
      state: 'PRIVATE_RAW_STATE', since: '2026-11-12', x: 3 },
  ],
}
const safe = (result: unknown) => {
  const serialized = JSON.stringify(result)
  for (const sentinel of ['SECRET', 'PRIVATE_COLUMN', 'PRIVATE_RAW_STATE']) assert.ok(!serialized.includes(sentinel))
}

test('stat publishes latest value, comparison and spark; gauge publishes only latest measurement', () => {
  const stat = widget('stat', { value: 'value', compareTo: 'previous', spark: 'value' })
  const result = projectDashboardResult(stat, data)
  assert.deepEqual(result.rows, [{ value: 15 }])
  assert.deepEqual(result.result, { kind: 'stat', delta: 0.5, trend: [10, 20, 15] })
  assert.equal(dashboardResultForView(stat, result), result, 'rendering must not recompute from redacted rows')
  safe(result)
  const gauge = projectDashboardResult(widget('gauge', { value: 'value', target: 'target' }), data)
  assert.deepEqual(gauge.rows, [{ value: 15, target: 30 }]); safe(gauge)
})

test('status publishes its mapped state, not its raw vocabulary; optional since needs no placeholder columns', () => {
  const status = projectDashboardResult(widget('status', { state: 'state', stateMap: { PRIVATE_RAW_STATE: 'ok' } }), data)
  assert.deepEqual(status.rows, [{}]); assert.equal(status.result?.state, 'ok'); safe(status)
  DashboardWidgetProjectionSchema.parse({ widgetId: randomUUID(), dashboardId: randomUUID(), projectId: randomUUID(),
    kind: 'status', schemaVersion: 1, dataset: status, state: 'fresh' })
})

test('category limits follow aggregation and preserve ties and source order', () => {
  const bar = projectDashboardResult(widget('bar', {
    category: 'category', series: [{ key: 'value', label: 'Value' }], limit: 1,
  }), data)
  assert.deepEqual(bar.rows, [{ category: 'A', value: 30 }]); safe(bar)
  const donut = projectDashboardResult(widget('donut', { category: 'category', value: 'value', limit: 12 }), {
    ...data, rows: Array.from({ length: 12 }, (_, i) => ({ category: `item-${i}`, value: 12 - i, hidden: 'SECRET' })),
  })
  assert.equal(donut.rows.length, 7)
  assert.equal(donut.result?.other, 15)
  assert.ok(!JSON.stringify(donut).includes('item-7')); safe(donut)
})

test('time and correlation expose only drawn points and selected labels', () => {
  const time = projectDashboardResult(widget('timeseries', { x: 'since', series: [{ key: 'value', label: 'Value' }] }), data)
  assert.deepEqual(time.rows, data.rows.map(row => ({ since: row.since, value: row.value }))); safe(time)
  const scatter = projectDashboardResult(widget('scatter', { x: 'x', y: 'value', label: 'category' }), {
    ...data, rows: [...data.rows, { x: null, value: 100, category: 'UNDRAWN_POINT' }],
  })
  assert.equal(scatter.rows.length, 3); assert.ok(!JSON.stringify(scatter).includes('UNDRAWN_POINT')); safe(scatter)
})

test('table keeps links, sorts before limiting, and carries scales/count without undisplayed records', () => {
  const table = projectDashboardResult(widget('table', { columns: [
    { key: 'category', label: 'Category', linkTo: 'link' }, { key: 'value', label: 'Value', display: 'bar' },
  ], sort: { key: 'previous', direction: 'asc' }, maxRows: 1 }), data)
  assert.deepEqual(table.rows, [{ category: 'A', link: 'https://example.org/a', value: 10 }])
  assert.equal(table.result?.totalRows, 3)
  assert.deepEqual(table.result?.columnMax, { value: 20 })
  assert.ok(!JSON.stringify(table).includes('previous')); safe(table)
})

test('stored filters run before compact truncation and projection; caller-supplied result metadata is not trusted', async () => {
  const definition = widget('stat', { value: 'value' })
  const rows = Array.from({ length: 100 }, (_, index) => ({ value: index, hidden: index % 2 ? 'keep' : 'SECRET' }))
  const projection = await buildWidgetProjection({ widget: { id: randomUUID(), dashboardId: randomUUID(),
    kind: 'stat', schemaVersion: 1, spec: definition }, projectId: randomUUID(),
    source: { outputColumns: data.columns, kind: 'static', latestDatasetId: randomUUID(), lastValidatedAt: new Date(),
      lastErrorCode: null, refreshMode: 'manual', intervalMinutes: null },
    dataset: { attachmentId: randomUUID(), fetchedAt: new Date() },
    dashboardPresentation: { filters: [{ id: randomUUID(), sourceId, column: 'hidden', label: 'Selected', values: ['keep'] }] },
    loadDataset: async () => ({ ...data, rows }),
  }, { compact: true })
  assert.deepEqual(projection.dataset?.rows, [{ value: 99 }]); safe(projection)
  const forged = { ...data, result: { kind: 'stat' as const, trend: [999] } }
  assert.deepEqual(projectDashboardResult(definition, forged).result?.trend, [])
})
