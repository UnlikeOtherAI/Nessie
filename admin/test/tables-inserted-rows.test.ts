import assert from 'node:assert/strict'
import test from 'node:test'
import { withInsertedRows } from '../src/components/features/tables/grid/inserted-rows.js'

const row = (id: number, version = 1) => ({ id: `r-${id}`, version, values: {} })
const read = (count: number) => Array.from({ length: count }, (_, index) => row(index + 1))

test('fetching the next 200 records keeps the inserted row in its editor slot', () => {
  const first = { row: row(4_341), after: 200 }
  const inserted = [first]
  assert.equal(withInsertedRows(read(200), inserted).rows[200], first.row)
  const { pending, rows } = withInsertedRows(read(400), inserted)
  assert.equal(pending, inserted)
  assert.equal(rows[200], first.row)
  assert.equal(rows[201]?.id, 'r-201')
  assert.equal(rows.length, 401)
  const second = { row: row(4_342), after: 400 }
  const third = { row: row(4_343), after: 400 }
  const next = withInsertedRows(read(600), [first, second, third])
  assert.equal(next.rows[200], first.row)
  assert.deepEqual(next.rows.slice(400, 404).map(item => item.id), ['r-400', 'r-4342', 'r-4343', 'r-401'])
})

test('a server read takes ownership without duplicating an insert or resurrecting a later deletion', () => {
  const loaded = [...read(240), row(241, 2)]
  const { pending, rows } = withInsertedRows(loaded, [{ row: row(241), after: 200 }])
  assert.equal(rows, loaded)
  assert.deepEqual(pending, [])
  assert.equal(withInsertedRows(read(240), pending).rows.length, 240)
})
