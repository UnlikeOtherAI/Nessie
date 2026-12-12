import assert from 'node:assert/strict'
import test, { after } from 'node:test'

import { JSDOM } from 'jsdom'
import * as ReactNamespace from 'react'
import type { EntitySearchResponse } from '@nessie/schemas'

;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/channels',
})

dom.window.matchMedia ??= ((query: string) => ({
  addEventListener: () => {},
  addListener: () => {},
  dispatchEvent: () => false,
  matches: false,
  media: query,
  onchange: null,
  removeEventListener: () => {},
  removeListener: () => {},
})) as unknown as typeof window.matchMedia

const unauthenticated = (async () =>
  new Response('{}', { headers: { 'content-type': 'application/json' }, status: 401 })) as typeof fetch

const previousGlobals = new Map<string, PropertyDescriptor | undefined>()
const domGlobals: Record<string, unknown> = {
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  fetch: unauthenticated,
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  localStorage: dom.window.localStorage,
  MouseEvent: dom.window.MouseEvent,
  navigator: dom.window.navigator,
  Node: dom.window.Node,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  window: dom.window,
}
for (const [key, value] of Object.entries(domGlobals)) {
  previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
  Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
}
after(() => {
  for (const [key, descriptor] of previousGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else Reflect.deleteProperty(globalThis, key)
  }
  dom.window.close()
})

const React = await import('react')
const { act, createElement: h, Fragment } = React
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, Route, Routes } = await import('react-router-dom')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { ApiClientProvider } = await import('@nessie/client-core')
const { AuthSessionProvider } = await import('../src/providers/AuthSessionProvider.js')
const { LocalBackProvider } = await import('../src/navigation/LocalBackContext.js')
const { TopBarSearch } = await import('../src/layouts/admin-shell/TopBarSearch.js')
const { SearchPage } = await import('../src/pages/SearchPage.js')

const OLD_ROUTES = [
  '/api/v1/identity/users', '/api/v1/agents', '/api/v1/integrations/apps', '/api/v1/messaging/channels/search', '/api/v1/tasks/projects/search',
  '/api/v1/messaging/messages/search', '/api/v1/tasks/search', '/api/v1/knowledge/search', '/api/v1/agents/thoughts/search',
]

const ticketHit = (id: string) => ({
  card: {
    ref: { kind: 'ticket', id }, title: `Ticket ${id}`, context: 'Launch',
    state: 'todo', updatedAt: null, destination: `/projects/p1/board?task=${id}`, visual: null,
  },
  passage: { text: `Fix checkout ${id}`, field: 'title', label: null },
  exact: false,
})

const responseFor = (path: string): EntitySearchResponse => {
  const url = new URL(path, 'http://localhost:5455')
  const query = url.searchParams.get('query') ?? ''
  const single = url.searchParams.get('kinds') === 'ticket'
  return {
    query,
    mode: url.searchParams.get('mode') === 'hybrid' ? 'hybrid' : 'lexical',
    hits: single ? [ticketHit('t1'), ticketHit('t2'), ticketHit('t3')] : [ticketHit('t1'), ticketHit('t2')],
    coverage: [
      { kind: 'ticket', state: 'searched', more: !single },
      { kind: 'mail_thread', state: 'timed_out' },
      { kind: 'crm_record', state: 'partial', more: false, reason: 'remote_admission' },
      { kind: 'app', state: 'not_offered', reason: 'section_disabled' },
      { kind: 'memory', state: 'not_connected' },
    ],
    next: single && !url.searchParams.get('cursor') ? 'next-page-2' : null,
  }
}

const until = async (ready: () => boolean, what: string) => {
  for (let waited = 0; waited < 4000 && !ready(); waited += 20) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  }
  assert.ok(ready(), what)
}

const mount = async (initialEntry: string, element: React.ReactElement) => {
  const calls: string[] = []
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } })
  const client = {
    get: async (path: string) => {
      calls.push(path)
      return path.startsWith('/api/v1/messaging/search') ? responseFor(path) : []
    },
  } as never

  await act(async () => {
    root.render(
      h(QueryClientProvider, { client: queryClient },
        h(AuthSessionProvider, null,
          h(ApiClientProvider, { client },
            h(MemoryRouter, { initialEntries: [initialEntry] },
              h(LocalBackProvider, null, h(Fragment, null, h(Routes, null, h(Route, { path: '*', element })))))))),
    )
  })

  const type = (selector: string, text: string) => act(async () => {
    const input = container.querySelector<HTMLInputElement>(selector)
    assert.ok(input, `input ${selector} exists`)
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, text)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })

  return {
    calls,
    container,
    settle: () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)) }),
    type,
    unmount: async () => {
      await act(async () => { root.unmount() })
      container.remove()
      queryClient.clear()
    },
    until,
    click: async (button: HTMLButtonElement) => act(async () => { button.click() }),
  }
}

test('the top bar makes one /api/v1/messaging/search read per settled query, asking local kinds only', async () => {
  const view = await mount('/channels', h(TopBarSearch))
  try {
    await view.until(() => Boolean(view.container.querySelector('.admin-topbar-search-input')), 'field rendered')
    await act(async () => { view.container.querySelector<HTMLInputElement>('input')?.focus() })
    for (const char of ['c', 'ch', 'che', 'chec']) await view.type('.admin-topbar-search-input', char)
    await view.settle()
    await view.until(() => view.calls.length > 0, 'one search read')
    await view.settle()
    assert.equal(view.calls.length, 1, view.calls.join('\n'))
    const url = new URL(view.calls[0] ?? '', 'http://localhost:5455')
    assert.equal(url.pathname, '/api/v1/messaging/search')
    assert.equal(url.searchParams.get('query'), 'chec')
    assert.ok(url.searchParams.get('kinds')?.includes('ticket'))
    assert.ok(!url.searchParams.get('kinds')?.includes('mail_thread'))
    for (const old of OLD_ROUTES) assert.ok(!view.calls.some((call) => call.includes(old)), old)
  } finally {
    await view.unmount()
  }
})

test('the results page makes one read for all kinds, pages one kind per More press, and shows coverage', async () => {
  const view = await mount('/search', h(SearchPage))
  try {
    await view.type('.admin-input-search', 'checkout')
    await view.until(() => view.calls.length > 0, 'results read')
    await view.settle()
    assert.equal(view.calls.length, 1)
    assert.equal(new URL(view.calls[0] ?? '', 'http://localhost:5455').searchParams.get('kinds'), null)

    await view.until(() => view.container.querySelector('[data-coverage-state="timed_out"]') !== null, 'coverage')
    assert.ok(view.container.querySelector('[data-coverage-state="partial"]'))
    assert.ok(view.container.querySelector('[data-coverage-state="not_connected"]'))
    assert.equal(view.container.querySelectorAll('[data-coverage-state="not_offered"]').length, 1,
      'only section_disabled is named, never outside_search or not_requested')

    const more = [...view.container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('More Tickets'))
    assert.ok(more, 'More Tickets button is drawn')
    await view.click(more)
    await view.until(() => view.calls.length === 2, 'one continuation read')
    await view.settle()
    const second = new URL(view.calls[1] ?? '', 'http://localhost:5455')
    assert.equal(second.searchParams.get('kinds'), 'ticket')
    assert.equal(view.container.textContent?.includes('Ticket t3'), true)
  } finally {
    await view.unmount()
  }
})
