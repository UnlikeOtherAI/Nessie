import type { SpreadsheetSelection } from '@nessie/schemas'

import { rangeContains } from './a1.js'
import type { SpreadsheetEngineModel } from './engine.js'
import { isFormula, moveReferences, shiftFormula, type TokenizeOptions } from './formula-shift.js'
import { forEachFormula } from './read.js'
import { runPaused } from './write.js'

// Copy and cut inside one workbook, built in our layer because the Node binding
// cannot paste: `pasteFromClipboard` on @ironcalc/nodejs 0.8.3 wants whole
// numbers as the keys of its clipboard, and a JavaScript object has only text.
//
// `test/copy.test.ts` holds this against the web binding, whose copy and paste
// do work.

export interface CopyCellsInput extends TokenizeOptions {
  from: { sheet: number; range: SpreadsheetSelection }
  to: { sheet: number; row: number; column: number }
  /** Empties the source, and every formula that named a moved cell follows it. */
  cut: boolean
}

export function copyCells(model: SpreadsheetEngineModel, input: CopyCellsInput): void {
  const { from, to, cut } = input
  const { range } = from
  const dr = to.row - range.r0
  const dc = to.column - range.c0
  const names = model.sheets().map((sheet) => sheet.name)
  const options = input.getTokens ? { getTokens: input.getTokens } : {}
  const move = {
    ...options,
    from: { sheet: names[from.sheet]!, range },
    to: { sheet: names[to.sheet]!, dr, dc },
  }
  const target = { r0: to.row, c0: to.column, r1: range.r1 + dr, c1: range.c1 + dc }

  // Everything is read first: the target can lie over the source.
  const lines = (first: number, last: number): number[] =>
    Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index)
  const block = lines(range.r0, range.r1).map((row) => lines(range.c0, range.c1).map((column) => ({
    content: model.cellContent(from.sheet, row, column) ?? '',
    style: model.cellStyle(from.sheet, row, column),
  })))
  const followers: { sheet: number; row: number; column: number; content: string }[] = []
  if (cut) {
    forEachFormula(model, (sheet, row, column, formula) => {
      if (sheet === from.sheet && rangeContains(range, row, column)) return
      if (sheet === to.sheet && rangeContains(target, row, column)) return
      const home = names[sheet]!
      const content = moveReferences(formula, { ...move, home: { before: home, after: home } })
      if (content !== formula) followers.push({ sheet, row, column, content })
    })
  }

  const arrived = (content: string): string => {
    if (!isFormula(content)) return content
    return cut
      ? moveReferences(content, { ...move, home: { before: move.from.sheet, after: move.to.sheet } })
      : shiftFormula(content, { ...options, dr, dc })
  }
  runPaused(model, () => {
    if (cut) model.rangeClear('all', from.sheet, range)
    block.forEach((line, row) => line.forEach((cell, column) =>
      model.setUserInput(to.sheet, to.row + row, to.column + column, arrived(cell.content))))
    model.setRangeStyles(to.sheet, to.row, to.column, block.map((line) => line.map((cell) => cell.style)))
    for (const { sheet, row, column, content } of followers) model.setUserInput(sheet, row, column, content)
  })
}
