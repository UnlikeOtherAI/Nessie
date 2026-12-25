import assert from 'node:assert/strict'
import test from 'node:test'

import { SpreadsheetEditInputSchema, type SpreadsheetEditOperation } from '@nessie/schemas'

import {
  foldHistory,
  inverseSheetEdits,
  inverseSummary,
  lastTouchedSeq,
  undoIsBlocked,
  type HistoryRow,
} from '../src/spreadsheet/person-history.js'
import { foreignMoveOf, rebaseOperation, type ForeignMove } from '../src/spreadsheet/person-rebase.js'

const edit = (seq: number): HistoryRow => ({ seq, undoKind: 'edit', undoOfSeq: null })
const step = (seq: number, undoKind: 'undo' | 'redo', undoOfSeq: number): HistoryRow => ({ seq, undoKind, undoOfSeq })

test('the journal folds into two stacks, and a new edit empties redo', () => {
  assert.deepEqual(foldHistory([edit(1), edit(4)]), { undo: [1, 4], redo: [] })
  assert.deepEqual(foldHistory([edit(1), edit(4), step(5, 'undo', 4)]), { undo: [1], redo: [4] })
  assert.deepEqual(
    foldHistory([edit(1), edit(4), step(5, 'undo', 4), step(6, 'undo', 1), step(7, 'redo', 1)]),
    { undo: [1], redo: [4] },
  )
  assert.deepEqual(foldHistory([edit(1), step(2, 'undo', 1), edit(3)]), { undo: [3], redo: [] })
})

test('an edit whose inverse was not kept closes what is under it', () => {
  assert.deepEqual(foldHistory([edit(1), { seq: 2, undoKind: 'final', undoOfSeq: null }, edit(3)]), { undo: [3], redo: [] })
})

test('an edit counts as last touched when it was last put back or taken out', () => {
  assert.equal(lastTouchedSeq([edit(1), step(5, 'undo', 1), step(8, 'redo', 1), step(9, 'undo', 3)], 1), 8)
})

test('undo is blocked by moved lines on its sheet, not by other cells', () => {
  const cell = { structuralKind: null, sheetIndexes: [0] }
  const inserted = { structuralKind: 'insertRows', sheetIndexes: [0] }
  assert.equal(undoIsBlocked(cell, [cell]), false)
  assert.equal(undoIsBlocked(cell, [inserted]), true)
  assert.equal(undoIsBlocked(cell, [{ ...inserted, sheetIndexes: [1] }]), false)
  assert.equal(undoIsBlocked(cell, [{ structuralKind: 'deleteSheet', sheetIndexes: [2] }]), true)
  assert.equal(undoIsBlocked(cell, [{ structuralKind: 'renameSheet', sheetIndexes: [0] }]), false)
  // Taking an inserted row back would take what somebody wrote in it.
  assert.equal(undoIsBlocked(inserted, [cell]), true)
})

test('an inverse says what it does to the grid', () => {
  const inverse = inverseSummary({
    structuralKind: 'moveRows',
    sheetIndexes: [0],
    cellCount: 0,
    touched: [],
    intents: [{ kind: 'moveRows', sheet: 0, start: 2, count: 3, delta: 4 }],
  })
  assert.equal(inverse.structuralKind, 'moveRows')
  assert.deepEqual(inverse.intents, [{ kind: 'moveRows', sheet: 0, start: 6, count: 3, delta: -4 }])
  assert.deepEqual(
    inverseSheetEdits([{ kind: 'moveSheet', from: 0, to: 2 }]),
    [{ kind: 'moveSheet', from: 2, to: 0 }],
  )
})

const insertedRow = (row: number, count = 1): ForeignMove =>
  ({ kind: 'edits', edits: [{ kind: 'insertRows', sheet: 0, row, count }] })
const setCells = (row: number, values: string[][]): SpreadsheetEditOperation =>
  ({ kind: 'setCells', sheet: 0, row, column: 2, values })

test('a value follows its row, and is refused when the row is gone', () => {
  assert.deepEqual(rebaseOperation(setCells(5, [['x']]), [insertedRow(3)]), setCells(6, [['x']]))
  assert.deepEqual(rebaseOperation(setCells(2, [['x']]), [insertedRow(3)]), setCells(2, [['x']]))
  assert.equal(
    rebaseOperation(setCells(5, [['x']]), [{ kind: 'edits', edits: [{ kind: 'deleteRows', sheet: 0, row: 5, count: 1 }] }]),
    null,
  )
})

test('a pasted block somebody split is refused, not laid over their row', () => {
  assert.equal(rebaseOperation(setCells(2, [['a'], ['b'], ['c']]), [insertedRow(3)]), null)
})

test('a change on another sheet does not move, and a sheet index follows its sheet', () => {
  const other: SpreadsheetEditOperation = { kind: 'setCells', sheet: 1, row: 5, column: 2, values: [['x']] }
  assert.deepEqual(rebaseOperation(other, [insertedRow(3)]), other)
  assert.deepEqual(
    rebaseOperation(other, [{ kind: 'edits', edits: [{ kind: 'deleteSheet', index: 0 }] }]),
    { ...other, sheet: 0 },
  )
  assert.equal(rebaseOperation(other, [{ kind: 'edits', edits: [{ kind: 'deleteSheet', index: 1 }] }]), null)
})

test('a whole column stays whole when a row goes in', () => {
  const bold: SpreadsheetEditOperation = {
    kind: 'style', sheet: 0, range: { r0: 1, c0: 2, r1: 1_048_576, c1: 2 }, style: { bold: true },
  }
  assert.deepEqual(rebaseOperation(bold, [insertedRow(3)]), bold)
})

test('a sort leaves no address for a cell inside it', () => {
  const sorted: ForeignMove = { kind: 'reordered', areas: [{ sheet: 0, r0: 1, c0: 1, r1: 10, c1: 3 }] }
  assert.equal(rebaseOperation(setCells(5, [['x']]), [sorted]), null)
  assert.deepEqual(rebaseOperation(setCells(20, [['x']]), [sorted]), setCells(20, [['x']]))
})

test('a restore moves everything somewhere unknown', () => {
  const move = foreignMoveOf({
    structuralKind: 'restore',
    sheetIndexes: [],
    summary: { structuralKind: 'restore', sheetIndexes: [], cellCount: 0, touched: [] },
  })
  assert.deepEqual(move, { kind: 'unknown' })
  assert.equal(rebaseOperation(setCells(1, [['x']]), [{ kind: 'unknown' }]), null)
})

test('a change to lines travels alone', () => {
  const base = { clientOpId: '8c2a7a5e-0a53-4b6f-9d43-6d3c6d0c3c11', baseSeq: 0 }
  const insert = { kind: 'insertLines', sheet: 0, axis: 'rows', start: 1, count: 1 }
  const value = { kind: 'setCells', sheet: 0, row: 1, column: 1, values: [['1']] }
  assert.equal(SpreadsheetEditInputSchema.safeParse({ ...base, operations: [insert] }).success, true)
  assert.equal(SpreadsheetEditInputSchema.safeParse({ ...base, operations: [value, value] }).success, true)
  assert.equal(SpreadsheetEditInputSchema.safeParse({ ...base, operations: [insert, value] }).success, false)
})
