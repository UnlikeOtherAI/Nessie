import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import type { TableColumn, TableRow } from '@nessie/schemas'
import { initializeLocalization } from '../src/i18n/i18n.js'
import { GridCellView } from '../src/components/features/tables/grid/GridCellView'
import { GridRow, type GridRowEvents } from '../src/components/features/tables/grid/GridRow'
import type { GridCell } from '../src/components/features/tables/grid/grid-keys'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

await initializeLocalization()

const yesNo = { yes: 'Yes', no: 'No' }

const booleanColumn: TableColumn = {
  id: '7e000000-0000-4000-8000-000000000001',
  key: 'approved',
  name: 'Approved',
  description: '',
  required: false,
  unique: false,
  position: 1,
  createdAt: '2026-12-01T00:00:00Z',
  createdBy: 'user:a',
  removedAt: null,
  removedBy: null,
  kind: 'boolean',
  options: {},
} as unknown as TableColumn

const makeRow = (value: boolean | null): TableRow => ({
  id: 'row-1',
  values: value === null ? {} : { approved: value },
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
} as unknown as TableRow)

test('Yes/No cells expose accessible checkbox semantics for unset, false, and true values', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const restore = installLoginRecoveryDom(dom)
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await act(async () => root.render(h('div', null,
      h(GridCellView, { canEdit: true, column: booleanColumn, locale: 'en-GB', value: undefined, yesNo }),
      h(GridCellView, { canEdit: true, column: booleanColumn, locale: 'en-GB', value: false, yesNo }),
      h(GridCellView, { canEdit: true, column: booleanColumn, locale: 'en-GB', value: true, yesNo }),
    )))
    const boxes = [...dom.window.document.querySelectorAll<HTMLButtonElement>('[data-testid="yes-no-box"]')]
    assert.equal(boxes.length, 3)
    for (const box of boxes) {
      assert.equal(box.getAttribute('role'), 'checkbox')
      assert.equal(box.getAttribute('aria-hidden'), null)
      assert.equal(box.getAttribute('aria-label'), 'Approved')
      assert.equal(box.disabled, false)
    }
    assert.equal(boxes[0]!.getAttribute('aria-checked'), 'false')
    assert.equal(boxes[1]!.getAttribute('aria-checked'), 'false')
    assert.equal(boxes[2]!.getAttribute('aria-checked'), 'true')
  } finally {
    await act(async () => root.unmount())
    restore()
    dom.window.close()
  }
})

test('single-clicking a Yes/No checkbox toggles without requiring double-click, and respects Shift and read-only', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const restore = installLoginRecoveryDom(dom)
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  const toggled: GridCell[] = []
  const doubleClicked: GridCell[] = []
  const events: GridRowEvents = {
    field: { current: null },
    pointerDown: () => {},
    doubleClick: (cell) => doubleClicked.push(cell),
    toggle: (cell) => toggled.push(cell),
    check: () => {},
    changeDraft: () => {},
    commit: () => {},
    cancel: () => {},
  }
  const renderRow = (canEdit: boolean, canSelect = canEdit) => h(GridRow, {
    canEdit,
    canSelect,
    checked: false,
    columns: [booleanColumn],
    cursor: null,
    editing: null,
    events,
    flashing: new Set(),
    height: 36,
    index: 2,
    locale: 'en-GB',
    row: makeRow(false),
    selected: null,
    top: 0,
    widths: [120],
    yesNo,
  })
  try {
    await act(async () => root.render(renderRow(true)))
    const box = dom.window.document.querySelector<HTMLButtonElement>('[data-testid="yes-no-box"]')!
    assert.ok(box)

    // Plain single-click toggles immediately.
    await act(async () => {
      box.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    assert.deepEqual(toggled, [{ row: 2, col: 0 }])

    // Shift+click extends selection rather than toggling the checkbox.
    await act(async () => {
      box.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    })
    assert.equal(toggled.length, 1)

    // Double-clicking directly on the checkbox does not trigger an extra cell double-click toggle.
    await act(async () => {
      box.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    })
    assert.equal(doubleClicked.length, 0)

    // During a search the gutter cannot select a row from the previous result.
    const gutter = dom.window.document.querySelector<HTMLInputElement>('[role="rowheader"] input')!
    assert.equal(gutter.disabled, false)
    await act(async () => root.render(renderRow(true, false)))
    assert.equal(gutter.disabled, true)
    assert.equal(box.disabled, false)

    // Read-only checkbox is disabled and ignores clicks.
    await act(async () => root.render(renderRow(false)))
    const readOnlyBox = dom.window.document.querySelector<HTMLButtonElement>('[data-testid="yes-no-box"]')!
    assert.equal(readOnlyBox.disabled, true)
    await act(async () => {
      readOnlyBox.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    assert.equal(toggled.length, 1)
  } finally {
    await act(async () => root.unmount())
    restore()
    dom.window.close()
  }
})
