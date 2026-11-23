import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'

import {
  createDocumentStreamEntry,
  type DocumentStreamEntry,
} from '../src/facades/threads/document-stream-entries'
import type { DocumentStreamStore } from '../src/facades/threads/document-stream-store'
import { catalogText } from './support/localization-assertions'
import { stubResizeObserver } from './support/resize-observer-stub'

/**
 * The document popup's code is not in the conversation's own download
 * (docs/standards/admin/first-load.md), and a document that starts streaming
 * opens the popup by itself, with no press to load it from. A feed that had no
 * warning — here, a session with no run seen before it — is still never
 * without the document: its chip stays while the code is on its way, and the
 * popup starts from everything the store holds, including what arrived before
 * it could paint.
 */

const THREAD = '40000000-0000-4000-8000-000000000001'
const SESSION = '40000000-0000-4000-8000-000000000002'
const RUN = '40000000-0000-4000-8000-000000000003'
const OPENING = 'Dear Anna,'
const WHOLE = 'Dear Anna, the September invoice is attached.'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/channels/general',
})
stubResizeObserver(dom.window as unknown as Window & typeof globalThis)
// jsdom scrolls nothing; the popup's cursor follower only needs the call to exist.
dom.window.HTMLElement.prototype.scrollTo = () => undefined

const React = await import('react')
const { act, createElement: h, useState } = React
const { createRoot } = await import('react-dom/client')
const { createMemoryRouter, RouterProvider } = await import('react-router-dom')
const { useDocumentStreamDialog } = await import('../src/components/features/channels/useDocumentStreamDialog')

// Every file in this package's UI suite shares one process, so the DOM globals
// are installed for the duration of a mount and removed again on unmount.
const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  localStorage: dom.window.localStorage,
  MouseEvent: dom.window.MouseEvent,
  navigator: dom.window.navigator,
  ResizeObserver: dom.window.ResizeObserver,
  window: dom.window,
}

/** The store a thread's stream writes into, holding one session's text. */
const liveStore = (initial: DocumentStreamEntry) => {
  let current = initial
  const listeners = new Set<() => void>()
  const store: DocumentStreamStore = {
    read: (sessionId) => (sessionId === current.sessionId ? current : undefined),
    subscribe: (_sessionId, listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  return {
    store,
    write: (markdown: string) => {
      current = { ...current, cursor: markdown.length, markdown }
      for (const listener of listeners) listener()
    },
  }
}

const mount = async (store: DocumentStreamStore) => {
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(domGlobals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const apiClient = {
    get: async () => ({
      items: [], meta: { hasMore: false, limit: 100, nextCursor: null, prevCursor: null, total: 0 },
    }),
  } as unknown as ApiClient
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity, retry: false }, queries: { gcTime: Infinity, retry: false } },
  })
  let showSessions: (sessions: DocumentStreamEntry[]) => void = () => undefined
  // The feed's own seam: the chips sit in the transcript, the popup beside it.
  const Feed = () => {
    const [sessions, setSessions] = useState<DocumentStreamEntry[]>([])
    showSessions = setSessions
    const { chips, dialog } = useDocumentStreamDialog(sessions, store, THREAD)
    return h('div', null, chips, dialog)
  }
  const router = createMemoryRouter([{ path: '*', element: h(Feed) }], { initialEntries: ['/channels/general'] })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(h(QueryClientProvider, { client: queryClient },
      h(ApiClientProvider, { client: apiClient }, h(RouterProvider, { router }))))
  })
  const wait = (ms: number) => act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
  const chip = () => dom.window.document.querySelector('[data-testid="document-stream-chip"]')
  const popup = () => dom.window.document.querySelector('[data-testid="document-stream-dialog"]')
  return {
    chip,
    popup,
    press: async (target: Element) => {
      await act(async () => {
        target.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
      })
    },
    // Synchronous on purpose: React runs the render, its effects and the
    // renders they ask for before this returns, and no file can arrive inside
    // one synchronous call. What is on screen afterwards is what a person sees
    // while the popup's code is still on its way.
    showNow: (sessions: DocumentStreamEntry[]) => { act(() => showSessions(sessions)) },
    untilPopup: async () => {
      // The file the feed asked for: once it is here, so is the popup.
      await act(async () => { await import('../src/components/features/channels/DocumentStreamDialog') })
      for (let turn = 0; turn < 200 && !popup(); turn += 1) await wait(10)
      assert.ok(popup(), 'the popup opened once its code had loaded')
    },
    unmount: async () => {
      await act(async () => root.unmount())
      container.remove()
      queryClient.clear()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
    wait,
  }
}

test('a document that starts streaming is on screen from its first frame to its popup', async () => {
  const entry: DocumentStreamEntry = {
    ...createDocumentStreamEntry({ runId: RUN, sessionId: SESSION, startedAt: '2026-11-23T10:00:00.000Z' }),
    cursor: OPENING.length,
    markdown: OPENING,
    title: 'Invoice letter.md',
  }
  const live = liveStore(entry)
  const view = await mount(live.store)
  try {
    assert.equal(view.chip(), null)
    assert.equal(view.popup(), null)

    // The session announces itself and opens its own popup, whose code this
    // feed had no reason to have yet.
    view.showNow([entry])
    assert.equal(view.popup(), null, 'the popup cannot be up before its code')
    assert.ok(view.chip(), 'the chip holds the document\'s place while the popup loads')
    assert.match(view.chip()?.textContent ?? '', /Invoice letter\.md/)

    // More of the document arrives before anything could paint it.
    await act(async () => live.write(WHOLE))
    await view.untilPopup()
    await view.wait(20)

    const popup = view.popup()
    assert.ok(popup)
    assert.equal(view.chip(), null, 'the popup replaces its chip')
    assert.match(popup.querySelector('[data-testid="document-stream-body"]')?.textContent ?? '',
      /Dear Anna, the September invoice is attached\./, 'nothing that arrived while the code loaded is missing')
    assert.match(popup.querySelector('[data-testid="document-stream-chars"]')?.textContent ?? '',
      new RegExp(String(WHOLE.length)))

    // Hide leaves the chip; pressing the chip finds the code already here.
    const hide = [...popup.querySelectorAll('button')]
      .find((button) => button.textContent === catalogText('channels', 'child.documentStream.hideButton'))
    assert.ok(hide, 'a streaming document offers Hide')
    await view.press(hide)
    assert.equal(view.popup(), null)
    const chip = view.chip()
    assert.ok(chip, 'the hidden document is back on its chip')
    await view.press(chip)
    assert.ok(view.popup(), 'a press on the chip opens the popup at once')
    assert.equal(view.chip(), null)
  } finally {
    await view.unmount()
  }
})
