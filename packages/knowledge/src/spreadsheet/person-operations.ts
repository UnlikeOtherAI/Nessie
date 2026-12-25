import {
  SPREADSHEET_LIMITS,
  SPREADSHEET_MAX_COLUMNS,
  SPREADSHEET_MAX_ROWS,
  selectionCellCount,
  type SpreadsheetBatchSummary,
  type SpreadsheetEditOperation,
  type SpreadsheetEditStyle,
  type SpreadsheetSelection,
} from '@nessie/schemas'
import {
  assertSupportedNumberFormatLiterals,
  copyCells,
  rectangleOf,
  runPaused,
  styledCellCount,
  summaryOf,
  usedRange,
  type SpreadsheetBorderArea,
  type SpreadsheetEngineModel,
  type SpreadsheetStructuralEdit,
} from '@nessie/spreadsheet'

import { applyObjectStyles, styleEditsOf, type SpreadsheetStyleInput } from './agent-edits.js'
import { editRefused, invalidRequest, tooLarge } from './errors.js'
import {
  advisorySummaryForAction,
  rebaseIntentsForAction,
  runSpreadsheetAction,
  sheetEditsForAction,
  type SpreadsheetAction,
} from './writes.js'

/**
 * One typed operation, carried out by the same helpers an agent's tools use.
 *
 * Almost every operation *is* one of the actions `writes.ts` already runs, in a
 * shape a phone can say. Only borders by edge, and copying inside the workbook,
 * have no action there and call the engine here.
 */

const axisKind = <R extends string, C extends string>(axis: 'rows' | 'columns', rows: R, columns: C): R | C =>
  axis === 'rows' ? rows : columns

type Actionable = Exclude<SpreadsheetEditOperation, { kind: 'style' } | { kind: 'copy' }>

const actionOf = (operation: Actionable): SpreadsheetAction => {
  switch (operation.kind) {
    case 'setCells':
      return {
        op: 'writeRange',
        sheet: operation.sheet,
        anchor: { row: operation.row, column: operation.column },
        rows: operation.values,
      }
    case 'clear':
      return { op: 'clearRange', sheet: operation.sheet, range: operation.range, kind: operation.what }
    case 'setHidden':
      return {
        op: 'axis',
        action: {
          kind: axisKind(operation.axis, 'setRowsHidden', 'setColumnsHidden'),
          sheet: operation.sheet,
          start: operation.start,
          end: operation.start + operation.count - 1,
          hidden: operation.hidden,
        },
      }
    case 'resize':
      return {
        op: 'axis',
        action: {
          kind: axisKind(operation.axis, 'setRowsHeight', 'setColumnsWidth'),
          sheet: operation.sheet,
          start: operation.start,
          end: operation.start + operation.count - 1,
          size: operation.size,
        },
      }
    case 'freeze':
      return {
        op: 'axis',
        action: {
          kind: axisKind(operation.axis, 'setFrozenRowsCount', 'setFrozenColumnsCount'),
          sheet: operation.sheet,
          count: operation.count,
        },
      }
    case 'insertLines':
    case 'deleteLines': {
      const insert = operation.kind === 'insertLines'
      const { sheet, count } = operation
      return operation.axis === 'rows'
        ? { op: 'axis', action: { kind: insert ? 'insertRows' : 'deleteRows', sheet, row: operation.start, count } }
        : { op: 'axis', action: { kind: insert ? 'insertColumns' : 'deleteColumns', sheet, column: operation.start, count } }
    }
    case 'moveLines':
      return {
        op: 'axis',
        action: {
          kind: axisKind(operation.axis, 'moveRows', 'moveColumns'),
          sheet: operation.sheet,
          start: operation.start,
          count: operation.count,
          delta: operation.delta,
        },
      }
    case 'sort':
      return {
        op: 'sortRange',
        sheet: operation.sheet,
        range: operation.range,
        keys: operation.keys,
        hasHeader: operation.hasHeader,
      }
    case 'addSheet':
      return { op: 'tab', action: { kind: 'addSheet', ...(operation.name ? { name: operation.name } : {}) } }
    case 'duplicateSheet':
    case 'deleteSheet':
      return { op: 'tab', action: { kind: operation.kind, sheet: operation.sheet } }
    case 'renameSheet':
      return { op: 'tab', action: { kind: 'renameSheet', sheet: operation.sheet, name: operation.name } }
    case 'moveSheet':
      return { op: 'tab', action: { kind: 'moveSheet', sheet: operation.sheet, toIndex: operation.to } }
    case 'setSheetHidden':
      return { op: 'tab', action: { kind: operation.hidden ? 'hideSheet' : 'unhideSheet', sheet: operation.sheet } }
    case 'setSheetColor':
      return { op: 'tab', action: { kind: 'setSheetColor', sheet: operation.sheet, color: operation.color } }
  }
}

/** What the operation is about to do, for the automatic version decided before it runs. */
export const advisorySummaryOf = (operation: SpreadsheetEditOperation): SpreadsheetBatchSummary => {
  if (operation.kind === 'style') return summaryOf(null, [operation.sheet], styledCellCount(operation.range), [])
  if (operation.kind === 'copy') {
    return summaryOf(null, [operation.sheet, operation.toSheet], selectionCellCount(operation.range), [])
  }
  return advisorySummaryForAction(actionOf(operation))
}

export type OperationResult = { summary: SpreadsheetBatchSummary; sheetEdits: SpreadsheetStructuralEdit[] }

export const runOperation = (
  model: SpreadsheetEngineModel,
  operation: SpreadsheetEditOperation,
): OperationResult => {
  assertSheets(model, operation)
  if (operation.kind === 'style') return { summary: runStyle(model, operation), sheetEdits: [] }
  if (operation.kind === 'copy') return { summary: runCopy(model, operation), sheetEdits: [] }

  assertNames(model, operation)
  let action = actionOf(operation)
  if (action.op === 'clearRange' && action.kind !== 'formatting') {
    // The engine walks every cell of a clear, so it is cut down to what the
    // sheet holds.
    const range = clippedToUsed(model, action.sheet, action.range)
    if (!range) return { summary: summaryOf(null, [action.sheet], 0, []), sheetEdits: [] }
    action = { ...action, range }
  }
  const sheetEdits = sheetEditsForAction(action, model.sheets().length)
  const intents = rebaseIntentsForAction(action)
  const summary = runSpreadsheetAction(model, action)
  return { summary: intents.length > 0 ? { ...summary, intents } : summary, sheetEdits }
}

const assertSheets = (model: SpreadsheetEngineModel, operation: SpreadsheetEditOperation): void => {
  const count = model.sheets().length
  const named = [
    ...('sheet' in operation ? [operation.sheet] : []),
    ...(operation.kind === 'copy' ? [operation.toSheet] : []),
  ]
  for (const sheet of named) {
    if (sheet >= count) throw invalidRequest('That sheet does not exist', { sheet })
  }
}

/** The two refusals a person can act on, so each needs a code of its own. */
const assertNames = (model: SpreadsheetEngineModel, operation: Actionable): void => {
  const sheets = model.sheets()
  const taken = (name: string, except: number): boolean =>
    sheets.some((sheet, index) => index !== except && sheet.name.toLowerCase() === name.toLowerCase())
  if ((operation.kind === 'renameSheet' && taken(operation.name, operation.sheet))
    || (operation.kind === 'addSheet' && operation.name && taken(operation.name, -1))) {
    throw editRefused('sheetNameTaken', 'Another sheet already has that name')
  }
  const visible = sheets.filter((sheet) => (sheet.state ?? 'visible') === 'visible').length
  const target = 'sheet' in operation ? sheets[operation.sheet] : undefined
  const removesVisible = (operation.kind === 'deleteSheet'
    || (operation.kind === 'setSheetHidden' && operation.hidden))
    && (target?.state ?? 'visible') === 'visible'
  if (removesVisible && visible <= 1) {
    throw editRefused('lastSheet', 'A workbook keeps at least one visible sheet')
  }
}

const isWholeAxis = (range: SpreadsheetSelection): boolean =>
  (range.r0 === 1 && range.r1 === SPREADSHEET_MAX_ROWS)
  || (range.c0 === 1 && range.c1 === SPREADSHEET_MAX_COLUMNS)

const withinUsed = (
  model: SpreadsheetEngineModel,
  sheet: number,
  range: SpreadsheetSelection,
): SpreadsheetSelection | null =>
  isWholeAxis(range) ? clippedToUsed(model, sheet, range) : range

const clippedToUsed = (
  model: SpreadsheetEngineModel,
  sheet: number,
  range: SpreadsheetSelection,
): SpreadsheetSelection | null => {
  const used = usedRange(model, sheet)
  if (!used) return null
  const clipped = {
    r0: range.r0,
    c0: range.c0,
    r1: Math.min(range.r1, used.r1),
    c1: Math.min(range.c1, used.c1),
  }
  return clipped.r1 < clipped.r0 || clipped.c1 < clipped.c0 ? null : clipped
}

const BORDER_TYPES = {
  all: 'All',
  outer: 'Outer',
  inner: 'Inner',
  top: 'Top',
  right: 'Right',
  bottom: 'Bottom',
  left: 'Left',
  none: 'None',
} as const satisfies Record<string, SpreadsheetBorderArea['type']>

/**
 * The style paths take `''` for "no colour" and have no null. `styleEditsOf`
 * reads only the properties that have a path, so borders and size pass by it.
 */
const pathStyleOf = (style: SpreadsheetEditStyle): SpreadsheetStyleInput => ({
  ...style,
  fontColor: style.fontColor === null ? '' : style.fontColor,
  background: style.background === null ? '' : style.background,
}) as SpreadsheetStyleInput

const runStyle = (
  model: SpreadsheetEngineModel,
  operation: Extract<SpreadsheetEditOperation, { kind: 'style' }>,
): SpreadsheetBatchSummary => {
  const { sheet, range, style } = operation
  if (style.numberFormat !== undefined) {
    try {
      assertSupportedNumberFormatLiterals(style.numberFormat)
    } catch (error) {
      throw editRefused('numberFormatRefused', error instanceof Error ? error.message : 'Unsupported number format')
    }
  }
  const count = styledCellCount(range)
  if (count > SPREADSHEET_LIMITS.maxCellsPerWrite) {
    throw tooLarge('That is too many cells to format at once', {
      cells: count,
      cap: SPREADSHEET_LIMITS.maxCellsPerWrite,
    })
  }
  runPaused(model, () => {
    for (const edit of styleEditsOf(pathStyleOf(style))) model.updateRangeStyle(sheet, range, edit.path, edit.value)
    if (style.borders) {
      model.setRangeBorder(sheet, range, {
        item: { style: style.borders.style, color: style.borders.color },
        type: BORDER_TYPES[style.borders.edges],
      })
    }
    // Written cell by cell, so a whole column is cut down to what it holds.
    const sized = style.fontSize === undefined ? null : withinUsed(model, sheet, range)
    if (sized && selectionCellCount(sized) > SPREADSHEET_LIMITS.maxCellsPerWrite) {
      throw tooLarge('That is too many cells to resize at once')
    }
    if (sized) applyObjectStyles(model, sheet, sized, { fontSize: style.fontSize! })
  })
  return summaryOf(null, [sheet], count, [rectangleOf(sheet, range)])
}

const runCopy = (
  model: SpreadsheetEngineModel,
  operation: Extract<SpreadsheetEditOperation, { kind: 'copy' }>,
): SpreadsheetBatchSummary => {
  const range = withinUsed(model, operation.sheet, operation.range)
  if (!range) return summaryOf(null, [operation.toSheet], 0, [])
  const count = selectionCellCount(range)
  if (count > SPREADSHEET_LIMITS.maxCellsPerWrite) {
    throw tooLarge('That is too many cells to copy at once', { cells: count, cap: SPREADSHEET_LIMITS.maxCellsPerWrite })
  }
  const target = {
    r0: operation.toRow,
    c0: operation.toColumn,
    r1: operation.toRow + range.r1 - range.r0,
    c1: operation.toColumn + range.c1 - range.c0,
  }
  if (target.r1 > SPREADSHEET_MAX_ROWS || target.c1 > SPREADSHEET_MAX_COLUMNS) {
    throw tooLarge('The copy does not fit on the sheet')
  }
  copyCells(model, {
    from: { sheet: operation.sheet, range },
    to: { sheet: operation.toSheet, row: operation.toRow, column: operation.toColumn },
    cut: operation.cut,
  })
  return summaryOf(null, [operation.sheet, operation.toSheet], count, [
    rectangleOf(operation.toSheet, target),
    ...(operation.cut ? [rectangleOf(operation.sheet, range)] : []),
  ])
}
