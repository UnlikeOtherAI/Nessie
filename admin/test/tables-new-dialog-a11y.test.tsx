import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'

import { installTestGlobals } from './support/install-test-globals.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

await initializeTestLocalization()

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/knowledge-base/tables',
})

const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  MouseEvent: dom.window.MouseEvent,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  requestAnimationFrame: (callback: FrameRequestCallback) =>
    setTimeout(() => callback(Date.now()), 0) as unknown as number,
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  window: dom.window,
}

const restoreAfterImport = installTestGlobals(domGlobals)
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { LocalBackProvider } = await import('../src/navigation/LocalBackContext.js')
const { NewTableDialog } = await import('../src/components/features/tables/dialogs/NewTableDialog.js')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
restoreAfterImport()

test('NewTableDialog associates a real label with #new-table-name and marks it required', async (t) => {
  t.after(installTestGlobals(domGlobals))
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const queries = new QueryClient({
    defaultOptions: { queries: { enabled: false, gcTime: Infinity, retry: false } },
  })
  const client = {
    ...createApiClient({ baseUrl: '', token: 'fixture' }),
    get: async () => [],
  }
  let created = 0

  try {
    await act(async () => {
      root.render(
        h(QueryClientProvider, { client: queries },
          h(ApiClientProvider, { client },
            h(LocalBackProvider, null,
              h(NewTableDialog, {
                error: null,
                onClose: () => undefined,
                onCreate: () => { created += 1 },
                open: true,
                pending: false,
              })))),
      )
    })

    const input = dom.window.document.querySelector<HTMLInputElement>('#new-table-name')
    const label = dom.window.document.querySelector<HTMLLabelElement>('label[for="new-table-name"]')
    const form = dom.window.document.querySelector<HTMLFormElement>('[role="dialog"] form')

    assert.ok(input, '#new-table-name input must be rendered')
    assert.ok(label, 'label[for="new-table-name"] must be programmatically associated')
    assert.equal(input.required, true, '#new-table-name must have required=true')
    assert.equal(label.htmlFor, 'new-table-name')
    assert.ok(Array.from(input.labels ?? []).includes(label), 'input.labels must include the Name label')
    assert.equal(form?.noValidate, true, 'dialog form validates inline rather than via native tooltips')

    const submitButton = dom.window.document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')
    assert.ok(submitButton)
    await act(async () => { submitButton.click() })

    assert.equal(created, 0)
    assert.equal(input.getAttribute('aria-invalid'), 'true')
    assert.ok(dom.window.document.querySelector('#new-table-name-error[role="alert"]'))
  } finally {
    await act(async () => root.unmount())
    queries.clear()
    container.remove()
  }
})
