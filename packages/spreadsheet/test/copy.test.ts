import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'

import type { SpreadsheetSelection } from '@nessie/schemas'

import { copyCells } from '../src/copy.js'
import type { SpreadsheetEngineModel } from '../src/engine.js'
import { mulberry32, nodeModel, rawWasm, type RawWasmForTests, type RawWasmModelForTests } from './support/engine.js'

// The oracle is the web binding's own copy and paste, which is what a person's
// Ctrl-C, Ctrl-X and Ctrl-V go through in the browser. The Node binding cannot
// paste, so `copy.ts` has to arrive at the same cells without it.

const ROWS = 8
const COLUMNS = 6
const LOOKED_AT = { rows: 20, columns: 14 }

const FORMULAS = [
  '=A1', '=$B$2', '=C$3+$A4', '=SUM(A1:B3)', '=SUM($A$1:C8)', '=SUM(A:A)', '=SUM(2:3)', '=Sheet1!B2*2',
  "='My Sheet'!A1+A2", '=SUM(Sheet1!A2:B4)', '="A1"&B3', '=IF(A1>3,B2,"no")', '=E5', '=SUM(B2:B2)',
]

const letter = (column: number): string => String.fromCharCode(64 + column)

describe('copyCells', () => {
  let binding: RawWasmForTests

  before(async () => { binding = await rawWasm() })

  const engine = (cells: readonly [number, number, string][]): RawWasmModelForTests => {
    const model = new binding.Model('copy', 'en', 'UTC', 'en')
    model.newSheet()
    model.renameSheet(1, 'My Sheet')
    for (const [row, column, text] of cells) model.setUserInput(0, row, column, text)
    return model
  }
  const ours = async (cells: readonly [number, number, string][]): Promise<SpreadsheetEngineModel> => {
    const model = await nodeModel('copy')
    model.newSheet()
    model.renameSheet(1, 'My Sheet')
    for (const [row, column, text] of cells) model.setUserInput(0, row, column, text)
    return model
  }
  const paste = (model: RawWasmModelForTests, range: SpreadsheetSelection, row: number, column: number, cut: boolean) => {
    model.setSelectedSheet(0)
    model.setSelectedCell(range.r0, range.c0)
    model.setSelectedRange(range.r0, range.c0, range.r1, range.c1)
    const clipboard = model.copyToClipboard()
    model.setSelectedCell(row, column)
    model.pasteFromClipboard(0, clipboard.range, clipboard.data, cut)
  }

  it('leaves the cells the engine leaves, for 200 random copies and cuts on one sheet', async () => {
    const random = mulberry32(20261225)
    const upTo = (last: number): number => 1 + Math.floor(random() * last)
    const failures: string[] = []
    for (let round = 0; round < 200; round++) {
      const cells: [number, number, string][] = []
      for (let row = 1; row <= ROWS; row++) {
        for (let column = 1; column <= COLUMNS; column++) {
          const dice = random()
          if (dice < 0.3) continue
          cells.push([row, column, dice < 0.6 ? String(row * column) : FORMULAS[upTo(FORMULAS.length) - 1]!])
        }
      }
      const r0 = upTo(ROWS)
      const c0 = upTo(COLUMNS)
      const range = { r0, c0, r1: Math.min(ROWS, r0 + upTo(3) - 1), c1: Math.min(COLUMNS, c0 + upTo(3) - 1) }
      const cut = random() < 0.5
      // Clear of the source: where a cut lies over itself the engine empties what it has just pasted.
      const [row, column] = [ROWS + upTo(4), upTo(8)]
      const theirs = engine(cells)
      paste(theirs, range, row, column, cut)
      const model = await ours(cells)
      copyCells(model, { from: { sheet: 0, range }, to: { sheet: 0, row, column }, cut })
      for (let r = 1; r <= LOOKED_AT.rows; r++) {
        for (let c = 1; c <= LOOKED_AT.columns; c++) {
          const [mine, expected] = [model.cellContent(0, r, c), theirs.getCellContent(0, r, c)]
          if (mine !== expected && failures.length < 10) {
            failures.push(`${cut ? 'cut' : 'copy'} ${JSON.stringify(range)} to ${letter(column)}${row}, at `
              + `${letter(c)}${r}: engine ${expected}  ours ${mine}`)
          }
        }
      }
    }
    assert.deepEqual(failures, [])
  })

  it('names the sheet once cut cells stand on another one', async () => {
    const model = await ours([
      [1, 1, '7'], [1, 2, '=A1+C1'], [1, 3, '1'],
      [5, 1, '=A1'], [5, 2, '=SUM(A1:B1)'], [5, 3, '=SUM(A1:C1)'],
    ])
    model.setUserInput(1, 9, 1, '=Sheet1!A1+B9')
    const range = { r0: 1, c0: 1, r1: 1, c1: 2 }
    copyCells(model, { from: { sheet: 0, range }, to: { sheet: 1, row: 3, column: 4 }, cut: true })
    assert.equal(model.cellContent(1, 3, 5), '=D3+Sheet1!C1')
    assert.equal(model.cellContent(0, 5, 1), "='My Sheet'!D3")
    assert.equal(model.cellContent(0, 5, 2), "=SUM('My Sheet'!D3:E3)")
    assert.equal(model.cellContent(0, 5, 3), '=SUM(A1:C1)')
    assert.equal(model.cellContent(1, 9, 1), "='My Sheet'!D3+B9")
    model.evaluate()
    assert.equal(model.formattedValue(1, 3, 5), '8')
    assert.equal(model.formattedValue(0, 5, 1), '7')
  })

  it('moves a block over itself, styles included', async () => {
    const model = await ours([[1, 1, 'a'], [2, 1, 'b'], [3, 1, '=A1']])
    model.updateRangeStyle(0, { r0: 1, c0: 1, r1: 1, c1: 1 }, 'font.b', 'true')
    const range = { r0: 1, c0: 1, r1: 2, c1: 1 }
    copyCells(model, { from: { sheet: 0, range }, to: { sheet: 0, row: 2, column: 1 }, cut: true })
    assert.deepEqual([1, 2, 3].map((row) => model.cellContent(0, row, 1)), ['', 'a', 'b'])
    assert.deepEqual([1, 2, 3].map((row) => model.cellStyle(0, row, 1).font?.b === true), [false, true, false])
  })
})
