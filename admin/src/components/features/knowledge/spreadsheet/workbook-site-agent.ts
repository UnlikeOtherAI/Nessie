import type { Model } from '@ironcalc/wasm'
import { formatA1Range, parseA1Range, selectionCellCount, type SpreadsheetIntent } from '@nessie/schemas'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import { assertSupportedNumberFormatLiterals } from '@nessie/spreadsheet/engine'
import Ajv from 'ajv'
import { applyIntent } from './live/apply-intent'
import { visibleWorkbookCells, type WorkbookViewport } from './workbook-visible-cells'

const MAX_CELLS = 100
const MAX_READ_BYTES = 12_000
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object', additionalProperties: false, properties, required,
})
const observation = { type: 'string', minLength: 1, maxLength: 80 }
const range = { type: 'string', minLength: 1, maxLength: 64 }
const boolean = { type: 'boolean' }
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }
const styleSchema = object({ bold: boolean, italic: boolean, underline: boolean, strike: boolean,
  wrap: boolean, fontColor: color, background: color,
  fontSize: { type: 'integer', minimum: 1, maximum: 200 },
  hAlign: { enum: ['general', 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'] },
  vAlign: { enum: ['top', 'center', 'bottom', 'justify', 'distributed'] },
  numberFormat: { type: 'string', minLength: 1, maxLength: 200 },
})
const schemas = {
  inspect: object({ range, limit: { type: 'integer', minimum: 1, maximum: MAX_CELLS } }),
  select: object({ observation, range, sheet: { type: 'integer', minimum: 0, maximum: 49 } }, ['observation']),
  write: object({ observation, range, values: { type: 'array', minItems: 1, maxItems: MAX_CELLS,
    items: { type: 'array', minItems: 1, maxItems: MAX_CELLS,
      items: { type: 'string', maxLength: 4000 } } } }, ['observation', 'range', 'values']),
  format: object({ observation, range, style: { ...styleSchema, minProperties: 1 } },
    ['observation', 'range', 'style']),
}
const validator = new Ajv({ strict: true })
const validators = { inspect: validator.compile(schemas.inspect), select: validator.compile(schemas.select),
  write: validator.compile(schemas.write), format: validator.compile(schemas.format) }
class WorkbookRefusal extends Error {
  constructor(readonly code: string) { super(code) }
}
const fail = (code: string): never => { throw new WorkbookRefusal(code) }
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
const key = (row: number, column: number) => `${row}:${column}`

type Options = {
  model: Model
  canEdit: () => boolean
  available: () => boolean
  editing: () => boolean
  viewport: () => WorkbookViewport | null
  flush: () => void
  redraw: () => void
}
type Lease = {
  id: string
  view: string
  cells: Map<string, string>
}

/** Tools use the mounted UI model and its existing journal bridge, never a server read/write shortcut. */
export const createWorkbookSiteAgentCapabilities = (options: Options): SiteAgentCapabilityDefinition[] => {
  const { model } = options
  let lease: Lease | null = null
  const current = () => {
    if (!options.available()) return fail('workbook_unavailable')
    if (options.editing()) return fail('workbook_edit_in_progress')
    const viewport = options.viewport()
    if (!viewport) return fail('workbook_not_visible')
    const view = model.getSelectedView()
    const sheets = model.getWorksheetsProperties()
    if (sheets[view.sheet]?.state !== 'visible') return fail('workbook_sheet_not_visible')
    const visible = visibleWorkbookCells(model, viewport)
    return { view, sheets, visible, signature: JSON.stringify({ view, viewport,
      sheets: sheets.map((sheet) => ({ name: sheet.name, state: sheet.state })) }) }
  }
  const cellState = (sheet: number, row: number, column: number) => JSON.stringify({
    content: model.getCellContent(sheet, row, column), style: model.getCellStyle(sheet, row, column),
  })
  const revalidate = (input: Record<string, unknown>) => {
    const state = current()
    if (!lease || lease.id !== input.observation || lease.view !== state.signature) return fail('stale_workbook_observation')
    for (const [ref, captured] of lease.cells) {
      const [row, column] = ref.split(':').map(Number) as [number, number]
      if (captured !== cellState(state.view.sheet, row, column)) return fail('stale_workbook_observation')
    }
    return state
  }
  const cellsInRange = (input: Record<string, unknown>) => {
    const state = revalidate(input)
    const selection = parseA1Range(input.range as string)
    if (selectionCellCount(selection) > MAX_CELLS) return fail('workbook_range_too_large')
    const cells: { row: number; column: number }[] = []
    for (let row = selection.r0; row <= selection.r1; row++) {
      for (let column = selection.c0; column <= selection.c1; column++) {
        if (!state.visible.rows.includes(row) || !state.visible.columns.includes(column)
          || !lease?.cells.has(key(row, column))) return fail('workbook_cell_not_observed')
        cells.push({ row, column })
      }
    }
    return { ...state, selection, cells }
  }
  const mutate = (intents: SpreadsheetIntent[]) => {
    if (!options.canEdit()) return fail('workbook_read_only')
    options.flush()
    lease = null
    model.pauseEvaluation()
    let status = 'applied_locally'
    try {
      for (const intent of intents) if (!applyIntent(model, intent)) return fail('unsupported_workbook_intent')
    } catch {
      status = 'outcome_unknown'
    } finally {
      try { model.resumeEvaluation(); model.evaluate(); options.flush(); options.redraw() }
      catch { status = 'outcome_unknown' }
    }
    return { status, persisted: false }
  }
  const definition = (kind: keyof typeof schemas, description: string, readOnly: boolean,
    run: (input: Record<string, unknown>) => unknown): SiteAgentCapabilityDefinition => ({
    name: `workbook_${kind}`, description, inputSchema: schemas[kind],
    annotations: { readOnlyHint: readOnly, untrustedContentHint: true, consequentialHint: !readOnly },
    execute: (input, { signal }) => {
      try {
        if (signal.aborted) return fail('cancelled')
        if (!validators[kind](input)) return fail('invalid_arguments')
        return run(input)
      } catch (error) {
        if (error instanceof WorkbookRefusal) return { status: 'refused', reason: error.code }
        throw error
      }
    },
  })

  return [
    definition('inspect', 'Read only fully visible cells on the current worksheet, its selection and visible sheet tabs. '
      + 'Returns a short-lived observation required for subsequent workbook actions. Select a cell to see its formula. '
      + 'Private workbook data stays in this current-page result.', true, (input) => {
      const state = current()
      const selection = input.range === undefined ? null : parseA1Range(input.range as string)
      if (selection && selectionCellCount(selection) > MAX_CELLS) return fail('workbook_range_too_large')
      if (selection) {
        for (let row = selection.r0; row <= selection.r1; row++) {
          if (!state.visible.rows.includes(row)) return fail('workbook_cell_not_visible')
        }
        for (let column = selection.c0; column <= selection.c1; column++) {
          if (!state.visible.columns.includes(column)) return fail('workbook_cell_not_visible')
        }
      }
      const limit = input.limit === undefined ? MAX_CELLS : Number(input.limit)
      const cells: { cell: string; value: string; input?: string; truncated?: boolean }[] = []
      const captured = new Map<string, string>()
      let truncated = false
      visible: for (const row of state.visible.rows) for (const column of state.visible.columns) {
        if (selection && (row < selection.r0 || row > selection.r1 || column < selection.c0 || column > selection.c1)) continue
        if (cells.length >= limit) { truncated = true; break visible }
        const value = model.getFormattedCellValue(state.view.sheet, row, column)
        const selectedInput = row === state.view.row && column === state.view.column
          ? model.getCellContent(state.view.sheet, row, column) : ''
        const cell = { cell: formatA1Range({ r0: row, c0: column, r1: row, c1: column }), value: value.slice(0, 500),
          ...(row === state.view.row && column === state.view.column
            ? { input: selectedInput.slice(0, 500) } : {}),
          ...(value.length > 500 || selectedInput.length > 500 ? { truncated: true } : {}) }
        if (bytes([...cells, cell]) > MAX_READ_BYTES) { truncated = true; break visible }
        cells.push(cell)
        captured.set(key(row, column), cellState(state.view.sheet, row, column))
      }
      lease = { id: crypto.randomUUID(), view: state.signature, cells: captured }
      return { observation: lease.id, sheet: state.view.sheet, selection: state.view.range, canEdit: options.canEdit(),
        sheets: state.sheets.slice(0, 50).map((sheet, index) => ({ index, name: sheet.name.slice(0, 80), visible: sheet.state === 'visible' }))
          .filter((sheet) => sheet.visible).map(({ index, name }) => ({ index, name })), cells, truncated }
    }),
    definition('select', 'Select a visible worksheet tab by its inspected index and/or navigate to an explicit A1 range. '
      + 'Does not read offscreen cells. Inspect again after navigation before editing or formatting.', true, (input) => {
      const state = revalidate(input)
      if (input.sheet === undefined && input.range === undefined) return fail('invalid_arguments')
      const sheet = input.sheet === undefined ? state.view.sheet : Number(input.sheet)
      if (state.sheets[sheet]?.state !== 'visible') return fail('workbook_sheet_not_visible')
      const firstVisible = (size: (index: number) => number) => {
        for (let index = 1; index <= 16_384; index++) if (size(index) > 0) return index
        return fail('workbook_no_visible_cell')
      }
      const selected = input.range === undefined && input.sheet !== undefined ? {
        r0: firstVisible((row) => model.getRowHeight(sheet, row)),
        c0: firstVisible((column) => model.getColumnWidth(sheet, column)), r1: 0, c1: 0,
      } : input.range === undefined ? null : parseA1Range(input.range as string)
      if (selected && selected.r1 === 0) { selected.r1 = selected.r0; selected.c1 = selected.c0 }
      if (selected && (model.getRowHeight(sheet, selected.r0) <= 0
        || model.getColumnWidth(sheet, selected.c0) <= 0)) return fail('workbook_cell_not_visible')
      lease = null
      if (sheet !== state.view.sheet) model.setSelectedSheet(sheet)
      if (selected) {
        model.setSelectedCell(selected.r0, selected.c0)
        model.setSelectedRange(selected.r0, selected.c0, selected.r1, selected.c1)
        model.setTopLeftVisibleCell(selected.r0, selected.c0)
      }
      options.redraw()
      return { status: 'selected', sheet, selection: model.getSelectedView().range }
    }),
    definition('write', 'Replace an explicit, freshly observed visible A1 range with a rectangular matrix of text or '
      + 'formula inputs (at most 100 cells). Refuses hidden/offscreen cells and pending user edits. '
      + 'Uses the current editor journal; applied_locally is not a durable-save receipt.', false, (input) => {
      const state = cellsInRange(input)
      const values = input.values as string[][]
      if (values.length !== state.selection.r1 - state.selection.r0 + 1
        || values.some((row) => row.length !== state.selection.c1 - state.selection.c0 + 1)
        || bytes(values) > 12_000) return fail('invalid_workbook_values')
      return { ...mutate(state.cells.map(({ row, column }) => ({ kind: 'setUserInput', sheet: state.view.sheet,
        row, column, value: values[row - state.selection.r0]![column - state.selection.c0]! }))),
      cells: state.cells.length, range: formatA1Range(state.selection) }
    }),
    definition('format', 'Format a freshly observed visible A1 range with the same font, alignment, colour, wrapping '
      + 'and number-format operations as the workbook toolbar. Refuses hidden/offscreen cells and pending user edits. '
      + 'Uses the current editor journal; applied_locally is not a durable-save receipt.', false, (input) => {
      const state = cellsInRange(input)
      const style = input.style as Record<string, string | number | boolean>
      if (style.numberFormat !== undefined) {
        try { assertSupportedNumberFormatLiterals(String(style.numberFormat)) }
        catch { return fail('unsupported_workbook_number_format') }
      }
      const paths: Record<string, string> = { bold: 'font.b', italic: 'font.i', underline: 'font.u',
        strike: 'font.strike', wrap: 'alignment.wrap_text', fontColor: 'font.color', background: 'fill.color',
        fontSize: 'font.size', hAlign: 'alignment.horizontal', vAlign: 'alignment.vertical', numberFormat: 'num_fmt' }
      return { ...mutate(Object.entries(style).map(([name, value]) => ({ kind: 'updateRangeStyle',
        sheet: state.view.sheet, range: state.selection, stylePath: paths[name]!, value: String(value) }))),
      cells: state.cells.length, range: formatA1Range(state.selection) }
    }),
  ]
}
