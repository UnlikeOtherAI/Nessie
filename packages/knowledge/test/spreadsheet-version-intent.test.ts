import assert from 'node:assert/strict'
import test from 'node:test'

import { SPREADSHEET_LIMITS } from '@nessie/schemas'

import { describeDestructiveOperation } from '../src/spreadsheet/apply.js'

test('destructive spreadsheet operations are recognised from the summary alone', () => {
  assert.equal(
    describeDestructiveOperation({
      structuralKind: 'deleteSheet',
      sheetIndexes: [0],
      cellCount: 0,
      touched: [],
    }),
    'deleteSheet',
  )
  assert.equal(
    describeDestructiveOperation({
      structuralKind: null,
      sheetIndexes: [0],
      cellCount: SPREADSHEET_LIMITS.destructiveCellsThreshold,
      touched: [],
    }),
    `change to ${SPREADSHEET_LIMITS.destructiveCellsThreshold} cells`,
  )
  assert.equal(
    describeDestructiveOperation({
      structuralKind: null,
      sheetIndexes: [0],
      cellCount: 1,
      touched: [],
    }),
    null,
    'ordinary cell edits do not require an xlsx safety write',
  )
})
