import { forEachFormula, type SpreadsheetEngineModel } from '@nessie/spreadsheet'

import { applyDiffs, isEmptyDiffPayload, wrapWorkbook, type SpreadsheetWorkbook } from './engine.js'

/**
 * Run a change and keep the engine's own inverse of it.
 *
 * The engine already knows how to take back anything it can do, deleted sheets
 * included, so nothing here works out an inverse. The one thing it forgets is
 * what a formula said before its cells were deleted: undoing that brings the
 * cells back and leaves `#REF!`, so such formulas are put back by hand
 * (`dropsReferences`). Otherwise this counts how many history
 * entries the change made, undoes exactly that many and keeps what came out of
 * the send queue, then redoes them and keeps that as the change itself.
 *
 * The count is the careful part. The cached model's history also holds other
 * people's changes, so one undo too many would put *their* work into this
 * person's inverse. The engine pushes to its history and to its send queue in
 * the same breath, one entry for each call that changed anything, so a call
 * made an entry exactly when the queue holds something afterwards.
 *
 * docs/standards/spreadsheets.md
 */

/** Calls that only read, or that pause and evaluate. Everything else is watched. */
const NEVER_RECORDS = /^(get|resolve|is|can|copyToClipboard|toBytes|save|pause|resume|evaluate)/

export type RecordedChange<T> = { result: T; diffs: Uint8Array; undoDiffs: Uint8Array }

export const recordChange = <T>(
  workbook: SpreadsheetWorkbook,
  body: (model: SpreadsheetEngineModel) => T,
  options: { dropsReferences?: boolean } = {},
): RecordedChange<T> => {
  const { native } = workbook
  const formulas = options.dropsReferences ? formulaTexts(workbook) : null
  // Drain anything a previous caller left behind so it is not counted here.
  native.flushSendQueue()
  let entries = 0
  const watched = new Proxy(native, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target)
      if (typeof member !== 'function') return member
      return (...args: unknown[]): unknown => {
        const answer: unknown = Reflect.apply(member, target, args)
        if (typeof key === 'string' && !NEVER_RECORDS.test(key)
          && !isEmptyDiffPayload(target.flushSendQueue())) entries += 1
        return answer
      }
    },
  })
  const result = body(wrapWorkbook(watched).model)

  native.pauseEvaluation()
  let diffs: Uint8Array
  let undoDiffs: Uint8Array
  try {
    const repeat = (times: number, step: () => void): void => {
      for (let done = 0; done < times; done++) step()
    }
    repeat(entries, () => native.undo())
    undoDiffs = native.flushSendQueue()
    const lost = formulas ? lostFormulas(formulas, formulaTexts(workbook)) : []
    repeat(entries, () => native.redo())
    diffs = native.flushSendQueue()
    if (lost.length > 0) {
      // Once more, this time with the formulas in the same payload.
      repeat(entries, () => native.undo())
      for (const [sheet, row, column, text] of lost) workbook.model.setUserInput(sheet, row, column, text)
      undoDiffs = native.flushSendQueue()
      // Writing them emptied the engine's redo, so the change comes back as what it sent.
      repeat(lost.length, () => native.undo())
      applyDiffs(workbook, diffs)
      native.flushSendQueue()
    }
  } finally {
    native.resumeEvaluation()
  }
  native.evaluate()
  return { result, diffs, undoDiffs }
}

type FormulaText = [sheet: number, row: number, column: number, text: string]

const formulaTexts = (workbook: SpreadsheetWorkbook): FormulaText[] => {
  const texts: FormulaText[] = []
  forEachFormula(workbook.model, (...formula) => { texts.push(formula) })
  return texts
}

/** The formulas that did not come back as they were. */
const lostFormulas = (before: readonly FormulaText[], after: readonly FormulaText[]): FormulaText[] => {
  const place = ([sheet, row, column]: FormulaText): string => `${sheet}:${row}:${column}`
  const now = new Map(after.map((formula) => [place(formula), formula[3]]))
  return before.filter((formula) => now.get(place(formula)) !== formula[3])
}
