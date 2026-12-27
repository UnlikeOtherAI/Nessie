import assert from 'node:assert/strict'
import test from 'node:test'
import { arrangeDropped, arrangeResized, arrangeSettled, arrangeStepped } from '../src/charts/arrange'
import type { NessieArrangeItem } from '../src/charts/arrange'
import {
  chartBar, chartLabelSlots, chartLayers, chartNameStarts, chartPosition, chartRuns, chartSectors, chartTicks,
} from '../src/charts/chartLayout'

test('ticks take round steps and always include zero', () => {
  assert.deepEqual(chartTicks([3, 17]), [0, 5, 10, 15, 20])
  assert.deepEqual(chartTicks([-4, 6]), [-5, -2.5, 0, 2.5, 5, 7.5])
  assert.deepEqual(chartTicks([]), [0, 0.25, 0.5, 0.75, 1])
  assert.equal(chartPosition(0, 0, 20), 1)
})

test('stacked layers sit on each other and a gap adds nothing', () => {
  const layers = chartLayers([[1, null], [2, 3]], 2, true)
  assert.deepEqual(layers[1], { base: [1, 0], top: [3, 3] })
  assert.deepEqual(chartRuns([1, null, 2, 3]), [[0], [2, 3]])
  assert.deepEqual(chartLabelSlots(10, 4), [0, 3, 6, 9])
})

test('a name stands under its place or nowhere', () => {
  const wide = [30, 30, 30, 30]
  assert.deepEqual(chartNameStarts([4, 60, 200, 296], wide, 300, 8), [0, 45, 185, 270])
  assert.deepEqual(chartNameStarts([4, 20, 250, 296], wide, 300, 8), [0, null, null, 270])
  assert.deepEqual(chartNameStarts([50], [30], 100, 8), [35])
  assert.deepEqual(chartNameStarts([], [], 100, 8), [])
})

test('bars run either side of zero and slices add up to the whole', () => {
  assert.deepEqual(chartBar(0, -5, -5, 5), { start: 0, length: 0.5 })
  assert.deepEqual(chartSectors([1, -2, 3]).map((slice) => slice.sweep), [90, 0, 270])
})

const tile = (id: string, column: number, row: number): NessieArrangeItem =>
  ({ id, title: id, column, row, width: 2, height: 4, minWidth: 2, maxWidth: 4 })

test('arranged tiles rise, push each other down and keep their limits', () => {
  const items = [tile('a', 0, 0), tile('b', 0, 4)]
  const rows = (next: NessieArrangeItem[]) => next.map((item) => item.row)
  assert.deepEqual(rows(arrangeSettled([tile('a', 0, 3), tile('b', 2, 9)])), [0, 0])
  assert.deepEqual(rows(arrangeStepped(items, 'b', 'up', 4)), [4, 0])
  assert.deepEqual(rows(arrangeStepped(items, 'a', 'down', 4)), [4, 0])
  assert.deepEqual(rows(arrangeDropped(items, 'b', 0, 1, 4)), [4, 0])
  const three = [...items, tile('c', 0, 8)]
  assert.deepEqual(rows(arrangeDropped(three, 'a', 0, 5, 4)), [4, 0, 8])
  assert.deepEqual(rows(arrangeDropped(three, 'a', 0, 1, 4)), [0, 4, 8])
  assert.equal(arrangeResized(items, 'a', 9, 0, 4)[0]?.width, 4)
  assert.equal(arrangeStepped(items, 'a', 'left', 4), items)
})
