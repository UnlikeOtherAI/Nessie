import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { initSync, Model } from '@ironcalc/wasm'
import { SPREADSHEET_MAX_COLUMNS } from '@nessie/schemas'
import {
  findInModel, indexFindRows, readFindRows, type FindOptions,
} from '../src/components/features/knowledge/spreadsheet/spreadsheet-find'

const require = createRequire(import.meta.url)
initSync({ module: readFileSync(require.resolve('@ironcalc/wasm/wasm_bg.wasm')) })

const sheets = [{ index: 0, name: 'First' }, { index: 1, name: 'Second' }]
const search: FindOptions = {
  inFormulas: false, matchCase: false, query: 'entry', regex: false, scope: 'workbook', wholeCell: false,
}

test('Find indexes unlabelled rows in sheet and row order, including the last possible column', () => {
  const model = new Model('Sparse', 'en', 'UTC', 'en')
  model.newSheet()
  model.setUserInput(0, 12, 205, 'entry')
  model.setUserInput(0, 12, 2, 'entry')
  model.setUserInput(0, 4, SPREADSHEET_MAX_COLUMNS, 'entry')
  model.setUserInput(1, 2, 3, 'entry')
  const scan = indexFindRows(model, [0, 1])
  assert.equal(readFindRows(scan, 0), undefined, 'a partial index cannot be searched')
  const rows = readFindRows(scan)
  assert.deepEqual(rows.get(0), [4, 12])
  assert.deepEqual(rows.get(1), [2])
  const matches = findInModel(model, sheets, 1, search, rows)
  assert.deepEqual(matches?.map(cell => [cell.sheet, cell.a1]), [[0, 'XFD4'], [0, 'B12'], [0, 'GW12'], [1, 'C2']])
  assert.deepEqual(findInModel(model, sheets, 1, { ...search, scope: 'sheet' }, rows)?.map(cell => cell.a1), ['C2'])
})

test('range Find excludes neighbours and skips the blank cells in a tall selection', () => {
  const model = new Model('Range', 'en', 'UTC', 'en')
  model.setUserInput(0, 3, 2, 'entry')
  model.setUserInput(0, 5, 3, 'entry')
  model.setUserInput(0, 5, 4, 'entry')
  model.setUserInput(0, 250_000, 2, 'entry')
  model.setUserInput(0, 250_001, 2, 'entry')
  const selection = { r0: 4, c0: 2, r1: 250_000, c1: 3 }
  const found = findInModel(model, sheets, 0, { ...search, selection, scope: 'range' })
  assert.deepEqual(found?.map(cell => cell.a1), ['C5', 'B250000'])
})
