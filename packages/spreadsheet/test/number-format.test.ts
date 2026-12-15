import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

import { UserModel } from '@ironcalc/nodejs'
import { Model, initSync } from '@ironcalc/wasm'

import { assertSupportedNumberFormatLiterals } from '../src/engine.js'
import { createNodeModel, loadWasmModelForTests } from '../src/node.js'
import { formatRange } from '../src/write.js'

const range = { r0: 1, c0: 1, r1: 1, c1: 3 }
const require = createRequire(import.meta.url)

// Raw bindings intentionally bypass Nessie's guard to prove the pinned defect.
for (const binding of ['node', 'wasm'] as const) {
  test(`${binding} pinned formatter rejects bare GBP while supported literal forms preserve numeric/formula inputs`, () => {
    initSync({ module: readFileSync(require.resolve('@ironcalc/wasm/wasm_bg.wasm')) })
    const native = binding === 'node' ? new UserModel('format', 'en', 'UTC', 'en') : null
    const wasm = binding === 'wasm' ? new Model('format', 'en', 'UTC', 'en') : null
    const model = native ?? wasm!
    model.setUserInput(0, 1, 1, '90')
    model.setUserInput(0, 1, 2, '=A1*1.36')
    model.setUserInput(0, 1, 3, 'Not stated')
    for (const [format, amount, total] of [
      ['£#,##0.00', '#VALUE!', '#VALUE!'],
      ['"£"#,##0.00', '£90.00', '£122.40'],
      ['\\£#,##0.00', '£90.00', '£122.40'],
      ['[$£]#,##0.00', '£90.00', '£122.40'],
      ['[$£-409]#,##0.00', '£90.00', '£122.40'],
      ['"cost ""£"0.00', 'cost "£90.00', 'cost "£122.40'],
      ['#,##0.00', '90.00', '122.40'],
    ]) {
      if (native) native.updateRangeStyle(0, 1, 1, 1, 3, 'num_fmt', format!)
      else wasm!.updateRangeStyle({ sheet: 0, row: 1, column: 1, width: 3, height: 1 }, 'num_fmt', format!)
      model.evaluate()
      assert.equal(model.getFormattedCellValue(0, 1, 1), amount, format)
      assert.equal(model.getFormattedCellValue(0, 1, 2), total, format)
      assert.equal(model.getFormattedCellValue(0, 1, 3), 'Not stated', format)
      assert.equal(model.getCellContent(0, 1, 1), '90')
      assert.equal(model.getCellContent(0, 1, 2), '=A1*1.36')
    }
  })

  test(`${binding} canonical style mutation rejects bare GBP without changing cells or its journal`, async () => {
    const model = binding === 'node' ? createNodeModel('guard') : await loadWasmModelForTests('guard')
    model.setUserInput(0, 1, 1, '90')
    model.flushSendQueue()
    assert.throws(() => model.updateRangeStyle(0, range, 'num_fmt', '£#,##0.00'), /Unsupported unquoted £/)
    assert.equal(model.cellContent(0, 1, 1), '90')
    assert.equal(model.formattedValue(0, 1, 1), '90')
    assert.deepEqual(Array.from(model.flushSendQueue()), [0])
    model.updateRangeStyle(0, range, 'num_fmt', '"£"#,##0.00')
    assert.equal(model.formattedValue(0, 1, 1), '£90.00')
  })
}

test('GBP literal guard follows quote, escape, bracket and spacing states without interpreting other formats', () => {
  for (const format of [
    '"£"0.00', '\\£0.00', '[$£-409]0.00', '"label ""£"0.00', '_£0.00', '*£0.00',
    '\\""£"0.00', '"#VALUE!"', '$0.00', '€0.00', 'yyyy-mm-dd', '0.00;[Red]\\£0.00',
  ]) assert.doesNotThrow(() => assertSupportedNumberFormatLiterals(format), format)
  for (const format of ['£0.00', '0.00;£0.00', '\\"£0.00', '"label \\"£0.00']) {
    assert.throws(() => assertSupportedNumberFormatLiterals(format), /Unsupported unquoted £/, format)
  }
})

test('a mixed formatting action validates GBP before any other style mutation', () => {
  const model = createNodeModel('preflight')
  model.setUserInput(0, 1, 1, '90')
  model.flushSendQueue()
  assert.throws(() => formatRange(model, { sheet: 0, range, styles: [
    { path: 'font.b', value: 'true' }, { path: 'num_fmt', value: '£0.00' },
  ] }), /Unsupported unquoted £/)
  assert.notEqual(model.cellStyle(0, 1, 1).font?.b, true)
  assert.deepEqual(Array.from(model.flushSendQueue()), [0])
})
