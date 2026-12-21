import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import type { TableColumn } from '@nessie/schemas'
import { initializeLocalization } from '../src/i18n/i18n.js'
import { CellEditor } from '../src/components/features/tables/grid/CellEditor'
import { installTestGlobals } from './support/install-test-globals'

await initializeLocalization()

const columnFor = (format: 'plain' | 'multiline'): TableColumn => ({
  id: '7e000000-0000-4000-8000-000000000001',
  key: 'notes',
  name: 'Notes',
  description: '',
  required: false,
  unique: false,
  position: 1,
  createdAt: '2026-12-01T00:00:00Z',
  createdBy: 'user:a',
  removedAt: null,
  removedBy: null,
  kind: 'text',
  options: { format },
} as unknown as TableColumn)

test('an editor opened by a typed key keeps the caret after that key, for short and long text', async () => {
  for (const [format, tag] of [['plain', 'INPUT'], ['multiline', 'TEXTAREA']] as const) {
    const { window } = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
    const restore = installTestGlobals({
      window, document: window.document, navigator: window.navigator,
      Element: window.Element, HTMLElement: window.HTMLElement,
      HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
      IS_REACT_ACT_ENVIRONMENT: true,
    })
    try {
      const { createRoot } = await import('react-dom/client')
      const root = createRoot(window.document.getElementById('root')!)
      try {
        await act(async () => root.render(h(CellEditor, {
          column: columnFor(format), error: null, initialText: 'b', label: 'Notes',
          onCancel: () => {}, onCommit: () => {}, pending: false,
        })))
        const field = window.document.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input')
        assert.ok(field, `${format}: the editor renders a field`)
        assert.equal(field.tagName, tag)
        assert.equal(field.value, 'b', `${format}: the field opens holding the key`)
        assert.equal(window.document.activeElement, field, `${format}: the field takes focus`)
        // Before the fix a long-text box opened with the caret at 0, so every key typed
        // after the first went in front of it ("b", then "r", "a" was saved as "arb").
        assert.equal(field.selectionStart, 1, `${format}: the caret sits after the key`)
        assert.equal(field.selectionEnd, 1, `${format}: nothing is selected`)
      } finally {
        await act(async () => root.unmount())
      }
    } finally {
      restore()
      window.close()
    }
  }
})
