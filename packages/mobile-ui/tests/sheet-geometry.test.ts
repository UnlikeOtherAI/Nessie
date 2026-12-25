import test from 'node:test'
import assert from 'node:assert/strict'
import { columnName, indexAt, offsetOf, rangeName, rangeOf, shownBetween } from '../src/lists/sheetGeometry'

test('column names go on after Z and ZZ', () => {
  assert.deepEqual([1, 26, 27, 52, 702, 703, 16384].map(columnName), ['A', 'Z', 'AA', 'AZ', 'ZZ', 'AAA', 'XFD'])
  assert.equal(rangeName(rangeOf({ row: 9, column: 3 }, { row: 4, column: 2 })), 'B4:C9')
  assert.equal(rangeName(rangeOf({ row: 4, column: 2 })), 'B4')
})

test('an axis adds up different and hidden sizes', () => {
  const axis = {
    count: 10_000, standard: 20, runs: [{ start: 5, end: 6, size: 0 }, { start: 3, end: 3, size: 50 }],
  }
  assert.deepEqual([1, 3, 4, 5, 7, 8].map((index) => offsetOf(axis, index)), [0, 40, 90, 110, 110, 130])
  assert.deepEqual([0, 39, 40, 89, 90, 110, 129, 130].map((at) => indexAt(axis, at)), [1, 2, 3, 3, 4, 7, 7, 8])
  assert.equal(indexAt(axis, 1e9), 10_000)
  assert.deepEqual(shownBetween(axis, 45, 130), [3, 4, 7])
})
