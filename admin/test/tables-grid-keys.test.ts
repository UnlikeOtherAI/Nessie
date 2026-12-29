import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applyMove, editingKeyAction, followGridRange, inRange, moveCell, rangeBox, selectedKeyAction, type GridRange,
} from '../src/components/features/tables/grid/grid-keys'

const bounds = { rows: 10, cols: 4 }
const at = (row: number, col: number): GridRange => ({ anchor: { row, col }, focus: { row, col } })

test('a refreshed selection follows only the original contiguous rows and columns, even when drawn backwards', () => {
  const entries = (...ids: string[]) => ids.map(id => ({ id }))
  const rows = entries('r1', 'r2', 'r3', 'r4')
  const columns = entries('a', 'b', 'c')
  const selected = { rows, columns, range: { anchor: { row: 3, col: 2 }, focus: { row: 1, col: 1 } } }
  assert.deepEqual(followGridRange(selected, rows.slice(1), columns.slice(1)),
    { anchor: { row: 2, col: 1 }, focus: { row: 0, col: 0 } })
  assert.equal(followGridRange(selected, entries('r1', 'r2', 'new', 'r4'), columns), null)
  assert.equal(followGridRange(selected, rows, entries('a', 'c', 'b')), null)
  assert.equal(followGridRange(selected, rows.slice(0, 3), columns), null)
  assert.equal(followGridRange({ ...selected, range: at(0, 0) }, rows.slice(1), columns), null)
})

test('arrow keys move the cursor one cell and stop at the edges', () => {
  assert.deepEqual(applyMove(at(0, 0), selectedKeyAction({ key: 'ArrowDown' }, { toggles: false }), bounds), at(1, 0))
  assert.deepEqual(applyMove(at(0, 0), selectedKeyAction({ key: 'ArrowUp' }, { toggles: false }), bounds), at(0, 0))
  assert.deepEqual(applyMove(at(2, 3), selectedKeyAction({ key: 'ArrowRight' }, { toggles: false }), bounds), at(2, 3))
  assert.deepEqual(applyMove(at(2, 3), selectedKeyAction({ key: 'ArrowLeft' }, { toggles: false }), bounds), at(2, 2))
  assert.deepEqual(moveCell({ row: 9, col: 0 }, 5, -5, bounds), { row: 9, col: 0 })
})

test('Tab moves right and Shift+Tab left; Home and End go to the ends of the row', () => {
  assert.deepEqual(applyMove(at(1, 1), selectedKeyAction({ key: 'Tab' }, { toggles: false }), bounds), at(1, 2))
  assert.deepEqual(applyMove(at(1, 1), selectedKeyAction({ key: 'Tab', shiftKey: true }, { toggles: false }), bounds),
    at(1, 0))
  assert.deepEqual(applyMove(at(1, 1), selectedKeyAction({ key: 'End' }, { toggles: false }), bounds), at(1, 3))
  assert.deepEqual(applyMove(at(1, 1), selectedKeyAction({ key: 'Home' }, { toggles: false }), bounds), at(1, 0))
})

test('Shift and an arrow stretch a block from where it started; Escape shrinks it back', () => {
  const stretched = applyMove(at(1, 1), selectedKeyAction({ key: 'ArrowDown', shiftKey: true }, { toggles: false }),
    bounds)
  const right = selectedKeyAction({ key: 'ArrowRight', shiftKey: true }, { toggles: false })
  const wider = applyMove(stretched, right, bounds)
  assert.deepEqual(wider, { anchor: { row: 1, col: 1 }, focus: { row: 2, col: 2 } })
  assert.deepEqual(rangeBox(wider), { top: 1, left: 1, rows: 2, cols: 2 })
  assert.equal(inRange(wider, { row: 2, col: 1 }), true)
  assert.equal(inRange(wider, { row: 3, col: 1 }), false)
  assert.deepEqual(applyMove(wider, selectedKeyAction({ key: 'Escape' }, { toggles: false }), bounds), at(1, 1))
})

test('Enter, F2 and typing start editing; typing puts the key in place of the value', () => {
  assert.deepEqual(selectedKeyAction({ key: 'Enter' }, { toggles: false }), { kind: 'edit' })
  assert.deepEqual(selectedKeyAction({ key: 'F2' }, { toggles: false }), { kind: 'edit' })
  assert.deepEqual(selectedKeyAction({ key: 'k' }, { toggles: false }), { kind: 'type', text: 'k' })
  assert.deepEqual(selectedKeyAction({ key: 'ž' }, { toggles: false }), { kind: 'type', text: 'ž' })
  assert.equal(selectedKeyAction({ key: 'c', metaKey: true }, { toggles: false }), null)
  assert.equal(selectedKeyAction({ key: 'v', ctrlKey: true }, { toggles: false }), null)
  assert.deepEqual(selectedKeyAction({ key: 'Delete' }, { toggles: false }), { kind: 'clear' })
})

test('on a Yes/No cell Space and Enter tick or untick it, and typing does nothing', () => {
  assert.deepEqual(selectedKeyAction({ key: ' ' }, { toggles: true }), { kind: 'toggle' })
  assert.deepEqual(selectedKeyAction({ key: 'Enter' }, { toggles: true }), { kind: 'toggle' })
  assert.equal(selectedKeyAction({ key: 'y' }, { toggles: true }), null)
  assert.deepEqual(selectedKeyAction({ key: ' ' }, { toggles: false }), { kind: 'type', text: ' ' })
})

test('in an editor Enter saves and moves down, Tab saves and moves right, Escape abandons', () => {
  assert.deepEqual(editingKeyAction({ key: 'Enter' }), { kind: 'commit', drow: 1, dcol: 0 })
  assert.deepEqual(editingKeyAction({ key: 'Tab' }), { kind: 'commit', drow: 0, dcol: 1 })
  assert.deepEqual(editingKeyAction({ key: 'Tab', shiftKey: true }), { kind: 'commit', drow: 0, dcol: -1 })
  assert.deepEqual(editingKeyAction({ key: 'Escape' }), { kind: 'cancel' })
  assert.equal(editingKeyAction({ key: 'ArrowDown' }), null)
  assert.equal(editingKeyAction({ key: 'Enter', shiftKey: true }, { multiline: true }), null)
  assert.deepEqual(applyMove(at(3, 2), editingKeyAction({ key: 'Enter' }), bounds), at(4, 2))
})
