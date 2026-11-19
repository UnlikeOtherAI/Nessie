import assert from 'node:assert/strict'
import test from 'node:test'
import type { TableRow } from '@nessie/schemas'
import {
  dropCell, EMPTY_OVERLAY, pruneOverlay, putCell, savedCell, withOverlay,
} from '../src/components/features/tables/grid/cell-overlay'

const row = (id: string, version: number, values: TableRow['values'] = {}): TableRow => ({ id, version, values })

test('a changed cell is drawn at once, over what the rows hold', () => {
  const rows = [row('r1', 3, { name: 'Old', done: false }), row('r2', 1, { name: 'Other' })]
  const overlay = putCell(EMPTY_OVERLAY, 'r1', 'done', true, 1)
  const shown = withOverlay(rows, overlay)
  assert.deepEqual(shown[0]?.values, { name: 'Old', done: true })
  assert.equal(shown[0]?.version, 3, 'the version stays the read one until the save answers')
  assert.equal(shown[1], rows[1], 'a row with no change is the same object, so it does not redraw')
  assert.equal(withOverlay(rows, EMPTY_OVERLAY), rows)
})

test('a saved cell carries the version its save answered with until a read catches up', () => {
  const rows = [row('r1', 3, { name: 'Old' })]
  const saved = savedCell(putCell(EMPTY_OVERLAY, 'r1', 'name', 'New', 1), 'r1', 'name', 1, 4)
  const shown = withOverlay(rows, saved)[0]
  assert.equal(shown?.values.name, 'New')
  assert.equal(shown?.version, 4, "the next save of the row names this tab's own version")
  // A read that still holds version 3 (it left before the save) does not undo the change.
  assert.equal(pruneOverlay(saved, rows), saved)
  // A read at version 4 or later takes over, whatever it holds: a later change by someone else wins.
  const caughtUp = [row('r1', 5, { name: 'Theirs' })]
  assert.equal(pruneOverlay(saved, caughtUp).size, 0)
  assert.equal(withOverlay(caughtUp, saved)[0]?.values.name, 'Theirs')
})

test('a refused save goes back to what the rows hold, and only for the change it was', () => {
  const rows = [row('r1', 3, { name: 'Old' })]
  const first = putCell(EMPTY_OVERLAY, 'r1', 'name', 'Typo', 1)
  const second = putCell(first, 'r1', 'name', 'Fixed', 2)
  // The first save's refusal arrives after the person typed again: the second value stays.
  assert.equal(withOverlay(rows, dropCell(second, 'r1', 'name', 1))[0]?.values.name, 'Fixed')
  assert.equal(withOverlay(rows, dropCell(second, 'r1', 'name', 2))[0]?.values.name, 'Old')
  // An answer for an older change does not mark the newer one saved.
  assert.equal(savedCell(second, 'r1', 'name', 1, 4).get('r1')?.get('name')?.savedAt, undefined)
})

test('cells of one row are kept apart', () => {
  const rows = [row('r1', 3, { name: 'Old', done: false })]
  let overlay = putCell(EMPTY_OVERLAY, 'r1', 'name', 'New', 1)
  overlay = putCell(overlay, 'r1', 'done', true, 2)
  overlay = savedCell(overlay, 'r1', 'name', 1, 4)
  const shown = withOverlay(rows, overlay)[0]
  assert.deepEqual(shown?.values, { name: 'New', done: true })
  // A read at version 4 has the name; the box's save is still going out.
  const pruned = pruneOverlay(overlay, [row('r1', 4, { name: 'New', done: false })])
  assert.deepEqual([...(pruned.get('r1')?.keys() ?? [])], ['done'])
  assert.equal(withOverlay([row('r1', 4, { name: 'New', done: false })], pruned)[0]?.values.done, true)
})
