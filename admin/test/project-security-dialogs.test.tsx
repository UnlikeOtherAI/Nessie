import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import type { ReactNode } from 'react'

import { installTestGlobals } from './support/install-test-globals.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

await initializeTestLocalization()

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/dev/deeptest',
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
const { NewSecurityProjectDialog } = await import('../src/components/features/deep-test/NewSecurityProjectDialog.js')
const { SecurityProjectMembersDialog } = await import(
  '../src/components/features/deep-test/SecurityProjectMembersDialog.js'
)
;(globalThis as typeof globalThis & { React: typeof React }).React = React
restoreAfterImport()

const draw = async (node: ReactNode, check: (dialog: HTMLElement) => Promise<void> | void) => {
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const queries = new QueryClient({ defaultOptions: { queries: { enabled: false, gcTime: Infinity, retry: false } } })
  const client = createApiClient({ baseUrl: '', token: 'fixture' })
  try {
    await act(async () => {
      root.render(
        h(QueryClientProvider, { client: queries },
          h(ApiClientProvider, { client }, h(LocalBackProvider, null, node))),
      )
    })
    const dialog = dom.window.document.querySelector<HTMLElement>('[role="dialog"]')
    assert.ok(dialog)
    await check(dialog)
  } finally {
    await act(async () => root.unmount())
    queries.clear()
    container.remove()
  }
}

const type = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set
  await act(async () => {
    setter?.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

const READY_CASES = [
  { review: 'started', reviewStarted: true, investigationId: 'i1', says: 'The first review has started.' },
  { review: 'was never created', reviewStarted: false, investigationId: null, says: 'choose Start a review.' },
  { review: 'was created but did not start', reviewStarted: false, investigationId: 'i1', says: 'choose Review again.' },
]
for (const { review, reviewStarted, investigationId, says } of READY_CASES) {
  test(`a new security project says when its review ${review}`, async (t) => {
    t.after(installTestGlobals(domGlobals))
    await draw(h(NewSecurityProjectDialog, {
      initialStep: 'people',
      onClose: () => undefined,
      onCreate: async () => ({ ok: true as const, projectId: 'p1', reviewStarted, investigationId }),
      onOpenProject: () => undefined,
      open: true,
      organisation: 'Northwind Labs',
      users: [],
    }), async (dialog) => {
      await type(dialog.querySelector<HTMLInputElement>('form input')!, 'Payments')
      await act(async () => {
        dialog.querySelector<HTMLButtonElement>('[data-testid="deep-test-new-create"]')!.click()
      })
      const ready = dialog.querySelector('[data-testid="deep-test-new-ready"]')?.textContent ?? ''
      assert.ok(ready.includes(says), ready)
      assert.equal(ready.includes('The first review has started.'), reviewStarted)
    })
  })
}

test('GitHub and GitLab ask for an address and a token, like any other Git server', async (t) => {
  t.after(installTestGlobals(domGlobals))
  for (const initialHost of ['github', 'gitlab', 'git'] as const) {
    await draw(h(NewSecurityProjectDialog, {
      initialHost,
      onClose: () => undefined,
      onCreate: async () => ({ ok: false as const }),
      onOpenProject: () => undefined,
      open: true,
      organisation: 'Northwind Labs',
      users: [],
    }), (dialog) => {
      assert.ok(dialog.querySelector('input[type="password"]'), `${initialHost} takes a token`)
      assert.match(dialog.textContent ?? '', /Repository address/)
    })
  }
})

test('the members of a security project are shown with their state in words', async (t) => {
  t.after(installTestGlobals(domGlobals))
  await draw(h(SecurityProjectMembersDialog, {
    members: (['verified', 'invited', 'checking', 'refused'] as const)
      .map((state) => ({ id: state, name: state, projects: [], state })),
    onAdd: async () => undefined,
    onClose: () => undefined,
    onRemove: async () => undefined,
    open: true,
    users: [],
  }), (dialog) => {
    const words = dialog.textContent ?? ''
    for (const word of ['Verified', 'Not verified yet', 'Being checked', 'Could not be verified']) {
      assert.ok(words.includes(word), word)
    }
    assert.doesNotMatch(words, /access\.p/)
  })
})
