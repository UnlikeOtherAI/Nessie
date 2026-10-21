import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { initSync, Model } from '@ironcalc/wasm'
import { createWorkbookSiteAgentCapabilities } from '../src/components/features/knowledge/spreadsheet/workbook-site-agent'
import { attachModelBridge, type BridgeFlush } from '../src/components/features/knowledge/spreadsheet/spreadsheet-model-bridge'
import { visibleWorkbookCells } from '../src/components/features/knowledge/spreadsheet/workbook-visible-cells'

const require = createRequire(import.meta.url)
initSync({ module: readFileSync(require.resolve('@ironcalc/wasm/wasm_bg.wasm')) })
const setup = () => {
  const model = new Model('Visible workbook', 'en', 'UTC', 'en')
  model.setUserInput(0, 1, 1, 'Visible heading')
  model.setUserInput(0, 2, 2, '42')
  model.setUserInput(0, 3, 1, 'HIDDEN_ROW_SENTINEL')
  model.setRowsHidden(0, 3, 3, true)
  model.setUserInput(0, 1, 3, 'HIDDEN_COLUMN_SENTINEL')
  model.setColumnsHidden(0, 3, 3, true)
  model.setUserInput(0, 100, 26, 'OFFSCREEN_SENTINEL')
  model.newSheet()
  model.renameSheet(1, 'Another visible sheet')
  model.newSheet()
  model.renameSheet(2, 'HIDDEN_SHEET_SENTINEL')
  model.setSelectedSheet(0)
  model.hideSheet(2)
  model.setSelectedCell(1, 1)
  model.evaluate()
  model.flushSendQueue()
  const flushes: BridgeFlush[] = []
  const bridge = attachModelBridge(model, { onFlush: (flush) => flushes.push(flush) })
  const state = { canEdit: true, available: true, editing: false, redraws: 0, paint: Promise.resolve(),
    viewport: { left: 0, top: 0, right: 500, bottom: 300 } }
  const definitions = createWorkbookSiteAgentCapabilities({ model, canEdit: () => state.canEdit,
    available: () => state.available, editing: () => state.editing, viewport: () => state.viewport,
    flush: bridge.flushNow, redraw: () => { state.redraws += 1; return state.paint } })
  const invoke = async (name: string, input: Record<string, unknown> = {}, signal = new AbortController().signal) => {
    const definition = definitions.find((item) => item.name === `workbook_${name}`)!
    return await definition.execute(input, { signal }) as Record<string, unknown>
  }
  const observe = async (input: Record<string, unknown> = {}) => String((await invoke('inspect', input)).observation)
  const close = () => { bridge.flushNow(); bridge.detach(); model.free() }
  return { model, state, flushes, definitions, invoke, observe, close }
}

test('workbook capabilities expose only visible cells and visible tabs; metadata contains no workbook data', async () => {
  const fixture = setup()
  try {
    const result = await fixture.invoke('inspect')
    const serialized = JSON.stringify(result)
    assert.ok(serialized.includes('Visible heading'))
    assert.ok(serialized.includes('Another visible sheet'))
    for (const marker of ['HIDDEN_ROW_SENTINEL', 'HIDDEN_COLUMN_SENTINEL', 'HIDDEN_SHEET_SENTINEL', 'OFFSCREEN_SENTINEL']) {
      assert.equal(serialized.includes(marker), false)
      assert.equal(JSON.stringify(fixture.definitions).includes(marker), false)
    }
    assert.equal(JSON.stringify(fixture.definitions).includes('Visible heading'), false)
    assert.deepEqual(await fixture.invoke('inspect', { range: 'Z100' }),
      { status: 'refused', reason: 'workbook_cell_not_visible' })
    assert.deepEqual(await fixture.invoke('select', { observation: result.observation, sheet: 2 }),
      { status: 'refused', reason: 'workbook_sheet_not_visible' })
    assert.deepEqual(await fixture.invoke('select', { observation: result.observation, range: 'A3' }),
      { status: 'refused', reason: 'workbook_cell_not_visible' })
  } finally { fixture.close() }
})

test('workbook edits and formatting use the real engine and existing intent journal', async () => {
  const fixture = setup()
  try {
    let observation = await fixture.observe()
    const written = await fixture.invoke('write', { observation, range: 'A1:B2',
      values: [['Changed heading', '2'], ['Row two', '=SUM(B1,40)']] })
    assert.equal(written.status, 'applied_locally')
    assert.equal(written.persisted, false)
    assert.equal(fixture.model.getFormattedCellValue(0, 2, 2), '42')
    assert.equal(fixture.flushes.at(-1)?.intents.filter((intent) => intent.kind === 'setUserInput').length, 4)
    assert.deepEqual(await fixture.invoke('write', { observation, range: 'A1', values: [['Replayed']] }),
      { status: 'refused', reason: 'stale_workbook_observation' })
    observation = await fixture.observe()
    const formatted = await fixture.invoke('format', { observation, range: 'A1:B2',
      style: { bold: true, fontSize: 22, background: '#123456', hAlign: 'center', wrap: true } })
    assert.equal(formatted.status, 'applied_locally')
    const style = fixture.model.getCellStyle(0, 2, 2).style
    assert.equal(style.font.b, true)
    assert.equal(style.font.sz, 22)
    assert.equal(style.fill.color, '#123456')
    assert.equal(style.alignment?.horizontal, 'center')
    assert.equal(style.alignment?.wrap_text, true)
    assert.equal(fixture.flushes.at(-1)?.intents.filter((intent) => intent.kind === 'updateRangeStyle').length, 5)
    assert.equal(fixture.state.redraws, 2)
  } finally { fixture.close() }
})

test('workbook preflight rejects unseen cells, invalid matrices and unknown arguments before any mutation', async () => {
  const fixture = setup()
  try {
    const observation = await fixture.observe({ limit: 1 })
    const attempts = [
      { input: { observation, range: 'B1', values: [['Unobserved']] }, reason: 'workbook_cell_not_observed' },
      { input: { observation, range: 'A1', values: [['a', 'b']] }, reason: 'invalid_workbook_values' },
      { input: { observation, range: 'A1', values: [['a']], pageId: 'another-document' }, reason: 'invalid_arguments' },
      { input: { observation, range: 'A1:ZZ100', values: [['a']] }, reason: 'workbook_range_too_large' },
    ]
    for (const attempt of attempts) assert.deepEqual(await fixture.invoke('write', attempt.input),
      { status: 'refused', reason: attempt.reason })
    assert.equal(fixture.model.getCellContent(0, 1, 1), 'Visible heading')
    assert.equal(fixture.flushes.length, 0)
  } finally { fixture.close() }
})

test('workbook leases refuse edits after a human changes cells, selection, permission, viewport or document lifetime',
  async () => {
    const fixture = setup()
    try {
      let observation = await fixture.observe()
      fixture.model.setUserInput(0, 1, 1, 'Human edit')
      assert.deepEqual(await fixture.invoke('write', { observation, range: 'A1', values: [['Overwrite']] }),
        { status: 'refused', reason: 'stale_workbook_observation' })
      assert.equal(fixture.model.getCellContent(0, 1, 1), 'Human edit')
      observation = await fixture.observe()
      fixture.model.setSelectedCell(2, 2)
      assert.equal((await fixture.invoke('write', { observation, range: 'A1', values: [['Overwrite']] })).reason,
        'stale_workbook_observation')
      observation = await fixture.observe()
      fixture.state.canEdit = false
      assert.equal((await fixture.invoke('write', { observation, range: 'A1', values: [['Overwrite']] })).reason,
        'workbook_read_only')
      fixture.state.canEdit = true
      fixture.state.viewport.right = 100
      assert.equal((await fixture.invoke('write', { observation, range: 'A1', values: [['Overwrite']] })).reason,
        'stale_workbook_observation')
      fixture.state.available = false
      assert.equal((await fixture.invoke('inspect')).reason, 'workbook_unavailable')
    } finally { fixture.close() }
  })

test('workbook navigation reveals another visible area only after selection and a fresh observation', async () => {
  const fixture = setup()
  try {
    const observation = await fixture.observe()
    const selected = await fixture.invoke('select', { observation, range: 'Z100' })
    assert.equal(selected.status, 'selected')
    assert.deepEqual(fixture.model.getSelectedView().range, [100, 26, 100, 26])
    assert.equal(JSON.stringify(selected).includes('OFFSCREEN_SENTINEL'), false)
    const current = await fixture.invoke('inspect')
    assert.ok(JSON.stringify(current).includes('OFFSCREEN_SENTINEL'))
    const another = await fixture.invoke('select', { observation: current.observation, sheet: 1 })
    assert.equal(another.status, 'selected')
    assert.equal(fixture.model.getSelectedView().sheet, 1)
  } finally { fixture.close() }
})

test('workbook drafts and cancellation refuse work, and the existing currency guard runs before formatting', async () => {
  const fixture = setup()
  try {
    const observation = await fixture.observe()
    fixture.state.editing = true
    assert.equal((await fixture.invoke('inspect')).reason, 'workbook_edit_in_progress')
    assert.equal((await fixture.invoke('write', { observation, range: 'A1', values: [['Overwrite']] })).reason,
      'workbook_edit_in_progress')
    fixture.state.editing = false
    const stopped = new AbortController()
    stopped.abort()
    assert.equal((await fixture.invoke('inspect', {}, stopped.signal)).reason, 'cancelled')
    const styleBefore = fixture.model.getCellStyle(0, 1, 1).style
    const result = await fixture.invoke('format', { observation, range: 'A1',
      style: { bold: true, numberFormat: '£#,##0.00' } })
    assert.deepEqual(result, { status: 'refused', reason: 'unsupported_workbook_number_format' })
    assert.deepEqual(fixture.model.getCellStyle(0, 1, 1).style, styleBefore)
    assert.equal(fixture.flushes.length, 0)
  } finally { fixture.close() }
})

test('visible workbook geometry includes frozen bands and excludes clipped and hidden cells', () => {
  const fixture = setup()
  try {
    fixture.model.setFrozenRowsCount(0, 1)
    fixture.model.setFrozenColumnsCount(0, 1)
    fixture.model.setTopLeftVisibleCell(10, 5)
    const cells = visibleWorkbookCells(fixture.model, { left: 0, top: 0, right: 500, bottom: 150 })
    assert.equal(cells.rows[0], 1)
    assert.equal(cells.rows[1], 10)
    assert.equal(cells.columns[0], 1)
    assert.equal(cells.columns[1], 5)
    assert.ok(!cells.rows.includes(3) && !cells.columns.includes(3))
  } finally { fixture.close() }
})

test('workbook inspection stops reading cells at its limit even on a densely packed viewport', async () => {
  const fixture = setup()
  try {
    const read = fixture.model.getFormattedCellValue.bind(fixture.model)
    let reads = 0
    fixture.model.getRowHeight = () => 1
    fixture.model.getColumnWidth = () => 1
    fixture.model.getFormattedCellValue = (sheet, row, column) => { reads += 1; return read(sheet, row, column) }
    const result = await fixture.invoke('inspect', { limit: 1 })
    assert.equal((result.cells as unknown[]).length, 1)
    assert.equal(result.truncated, true)
    assert.equal(reads, 1)
  } finally { fixture.close() }
})

test('a partial engine failure remains an unknown local outcome and still drains the existing journal', async () => {
  const fixture = setup()
  try {
    const observation = await fixture.observe()
    const write = fixture.model.setUserInput.bind(fixture.model)
    fixture.model.setUserInput = (sheet, row, column, value) => {
      if (column === 2) throw new Error('Synthetic engine refusal')
      write(sheet, row, column, value)
    }
    const result = await fixture.invoke('write', { observation, range: 'A1:B1', values: [['First local edit', 'Second']] })
    assert.equal(result.status, 'outcome_unknown')
    assert.equal(result.persisted, false)
    assert.equal(fixture.model.getCellContent(0, 1, 1), 'First local edit')
    assert.equal(fixture.model.getCellContent(0, 1, 2), '')
    assert.equal(fixture.flushes.at(-1)?.intents.length, 1)
  } finally { fixture.close() }
})

test('workbook navigation and edits complete only after their owner has finished redrawing', async () => {
  for (const action of ['select', 'write', 'format']) {
    const fixture = setup()
    let release!: () => void
    try {
      const observation = await fixture.observe()
      fixture.state.paint = new Promise<void>((resolve) => { release = resolve })
      let completed = false
      const result = fixture.invoke(action, { observation, range: 'A1',
        ...(action === 'write' ? { values: [['After paint']] } : {}),
        ...(action === 'format' ? { style: { bold: true } } : {}),
      }).then((value) => { completed = true; return value })
      for (let index = 0; index < 8; index++) await Promise.resolve()
      assert.equal(fixture.state.redraws, 1)
      assert.equal(completed, false)
      release()
      const receipt = await result
      assert.equal(receipt.status, action === 'select' ? 'selected' : 'applied_locally', JSON.stringify(receipt))
      if (action !== 'select') assert.equal(receipt.persisted, false, JSON.stringify(receipt))
      assert.equal(completed, true)
    } finally { release?.(); fixture.close() }
  }
})
