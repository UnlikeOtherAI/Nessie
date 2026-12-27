import assert from 'node:assert/strict'
import test from 'node:test'
import { firstFilterRange } from '../src/components/features/knowledge/spreadsheet/filter-range'

const extent = { rows: 5, columns: 3 }
const cell = { r0: 3, c0: 3, r1: 3, c1: 3 }

test('a single active cell starts the first filter on the used sheet, including its headers', () => {
  assert.deepEqual(firstFilterRange(cell, extent), { r0: 1, c0: 1, r1: 5, c1: 3 })
})

test('a selected block keeps its own header row and stops at the last used cell', () => {
  const block = { r0: 2, c0: 2, r1: 9, c1: 7 }
  assert.deepEqual(firstFilterRange(block, extent), { r0: 2, c0: 2, r1: 5, c1: 3 })
  const oneColumn = { r0: 2, c0: 2, r1: 4, c1: 2 }
  assert.deepEqual(firstFilterRange(oneColumn, extent), oneColumn)
})

test('a first filter needs a header and data within the used area', () => {
  assert.equal(firstFilterRange(cell, { rows: 0, columns: 0 }), null)
  assert.equal(firstFilterRange(cell, { rows: 1, columns: 3 }), null)
  assert.equal(firstFilterRange({ r0: 3, c0: 1, r1: 3, c1: 2 }, extent), null)
  assert.equal(firstFilterRange({ r0: 2, c0: 4, r1: 5, c1: 6 }, extent), null)
})
