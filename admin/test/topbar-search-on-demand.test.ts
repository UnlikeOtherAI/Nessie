import assert from 'node:assert/strict'
import test, { after } from 'node:test'

import { JSDOM } from 'jsdom'
import * as ReactNamespace from 'react'

import { installTestGlobals } from './support/install-test-globals'
import { catalogText } from './support/localization-assertions.js'

/**
 * The top bar's search field is in the first download; what it shows once it
 * is used (the hits, the Text/Semantic toggle) is fetched when a person
 * reaches for it (docs/standards/admin/first-load.md).
 *
 * The field must behave as one control across that seam: nothing a person
 * types while the code is on its way may be lost, and the keyboard cursor
 * must walk the list the moment there is one. Asserted through the rendered
 * field and the router's location, in the order a person meets them, because
 * the first test is the only one that sees the code arrive.
 */

;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/channels',
})

// The session provider reconciles against the API on mount. Nothing here is
// signed in and no server is running, so answer it rather than open sockets.
const unauthenticated = (async () =>
  new Response('{}', { headers: { 'content-type': 'application/json' }, status: 401 })) as typeof fetch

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

const domGlobals = {
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  fetch: unauthenticated,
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

after(() => dom.window.close())

const React = await import('react')
const { act, createElement: h, Fragment } = React
const { createRoot } = await import('react-dom/client')
const { MemoryRouter, useLocation } = await import('react-router-dom')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { ApiClientProvider } = await import('@nessie/client-core')
const { AuthSessionProvider } = await import('../src/providers/AuthSessionProvider.js')
const { LocalBackProvider } = await import('../src/navigation/LocalBackContext.js')
const { TopBarSearch } = await import('../src/layouts/admin-shell/TopBarSearch.js')

// A public project the reader is not in: listed with a link and a folder tile,
// so the list draws without asking for a picture.
const SEARCH_RESPONSE = {
  query: 'topic',
  mode: 'lexical',
  hits: [{
    card: {
      ref: { kind: 'project', id: 'project-1' }, title: 'Topic planning', context: null,
      state: null, updatedAt: null, destination: '/projects/project-1',
      visual: { type: 'project', avatarAttachmentId: null, avatarEmoji: null, visibility: 'public' },
    },
    passage: null,
    exact: false,
  }],
  coverage: [],
  next: null,
}

const defaultClient = {
  get: async (path: string) => {
    if (!path.startsWith('/api/v1/messaging/search')) return []
    const url = new URL(path, 'http://localhost:5455')
    const query = url.searchParams.get('query') ?? ''
    if (query === 'topic') return SEARCH_RESPONSE
    return { query, mode: url.searchParams.get('mode') === 'hybrid' ? 'hybrid' : 'lexical', hits: [], coverage: [], next: null }
  },
} as never

const mount = async (customClient: typeof defaultClient = defaultClient) => {
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  // `gcTime: 0` so no cache timer outlives the assertions.
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: 0, retry: false } } })
  let location = ''
  const Probe = () => {
    const current = useLocation()
    location = `${current.pathname}${current.search}`
    return null
  }

  await act(async () => {
    root.render(
      h(QueryClientProvider, { client: queryClient },
        h(AuthSessionProvider, null,
          h(ApiClientProvider, { client: customClient },
            h(MemoryRouter, { initialEntries: ['/channels'] },
              h(LocalBackProvider, null, h(Fragment, null, h(Probe), h(TopBarSearch))))))),
    )
  })

  const input = container.querySelector<HTMLInputElement>('.admin-topbar-search-input')
  assert.ok(input, 'the field is drawn')
  const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set
  assert.ok(setValue)

  // Real time, in small steps: the code arrives through a real `import()` and
  // the search debounces what is typed.
  const until = async (ready: () => boolean, what: string) => {
    for (let waited = 0; waited < 5000 && !ready(); waited += 20) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
    }
    assert.ok(ready(), what)
  }

  return {
    container,
    input,
    key: (key: string) => act(async () => {
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }))
    }),
    // Whether the list is drawn. A boolean, because a failed comparison of a
    // jsdom element spends minutes printing the whole document.
    listed: () => container.querySelector('[role="listbox"]') !== null,
    listbox: () => container.querySelector('[role="listbox"]'),
    location: () => location,
    options: () => [...container.querySelectorAll('[role="option"]')],
    // Focus the field and type in one turn, as fast fingers do: on a first
    // reach nothing can have arrived between the two.
    reach: (text: string) => act(async () => {
      input.focus()
      setValue.call(input, text)
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    }),
    toggle: () => container.querySelector('.admin-topbar-search-toggle'),
    unmount: async () => {
      await act(async () => { root.unmount() })
      container.remove()
      queryClient.clear()
    },
    until,
  }
}

test('what is typed while the results code is on its way is kept and then listed', async (t) => {
  t.after(installTestGlobals(domGlobals))
  const search = await mount()
  try {
    // First paint: the field alone. The toggle's seat is there, closed; when
    // an earlier file in the shared process already loaded the surface, its
    // toggle is present straight away.
    const surfaceAlreadyLoaded = (search.toggle()?.childElementCount ?? 0) > 0
    assert.equal(search.input.getAttribute('role'), 'combobox')
    assert.equal(search.input.getAttribute('aria-expanded'), 'false')
    if (!surfaceAlreadyLoaded) {
      assert.equal(search.toggle()?.className, 'admin-topbar-search-toggle')
      assert.equal(search.toggle()?.childElementCount, 0)
    }

    // Reaching for the field starts the download, and typing does not wait for it.
    await search.reach('topic')
    assert.equal(search.input.value, 'topic')

    await search.until(search.listed, 'the hits are listed once the code arrives')
    assert.equal(search.input.value, 'topic', 'what was typed is still in the field')
    assert.equal(search.input.getAttribute('aria-expanded'), 'true')
    assert.equal(search.input.getAttribute('aria-controls'), search.listbox()?.id)
    assert.ok(search.listbox()?.textContent?.includes(catalogText('search', 'fulltextHelp')),
      'the list says which kind of search it ran')

    // The toggle opens with its content, as it does when the field is focused.
    assert.equal(search.toggle()?.className, 'admin-topbar-search-toggle is-open')
    assert.ok(search.toggle()?.querySelector('[role="radiogroup"]'), 'the Text/Semantic toggle is drawn')
  } finally {
    await search.unmount()
  }
})

test('the keyboard cursor walks the list and Enter opens the hit', async (t) => {
  t.after(installTestGlobals(domGlobals))
  const search = await mount()
  try {
    await search.reach('topic')
    await search.until(() => search.options().length > 0, 'the project is listed')

    const [option] = search.options()
    assert.match(option.textContent ?? '', /Topic planning/)
    assert.equal(option.getAttribute('aria-selected'), 'true')
    assert.equal(search.input.getAttribute('aria-activedescendant'), option.id)

    // One hit: the cursor wraps onto it in either direction.
    await search.key('ArrowDown')
    assert.equal(search.input.getAttribute('aria-activedescendant'), option.id)
    await search.key('ArrowUp')
    assert.equal(search.input.getAttribute('aria-activedescendant'), option.id)

    await search.key('Enter')
    await search.until(() => search.location() === '/projects/project-1', 'Enter opens the hit')
    assert.equal(search.input.value, '', 'opening a hit clears the field')
    assert.equal(search.listed(), false)
    assert.equal(search.toggle()?.childElementCount, 0, 'mode toggle unmounts after navigating to a hit')
  } finally {
    await search.unmount()
  }
})

test('Escape closes the list and clears the field', async (t) => {
  t.after(installTestGlobals(domGlobals))
  const search = await mount()
  try {
    await search.reach('topic')
    await search.until(search.listed, 'the list is open')

    await search.key('Escape')
    assert.equal(search.input.value, '')
    assert.equal(search.listed(), false)
    assert.equal(search.input.getAttribute('aria-expanded'), 'false')
    assert.equal(search.toggle()?.className, 'admin-topbar-search-toggle')
    assert.equal(search.toggle()?.childElementCount, 0, 'mode toggle unmounts when closed')
  } finally {
    await search.unmount()
  }
})

test('a subsequent unmatched query never displays stale results from a previous query', async (t) => {
  t.after(installTestGlobals(domGlobals))
  const mismatchedClient = {
    get: async (path: string) => {
      if (!path.startsWith('/api/v1/messaging/search')) return []
      const url = new URL(path, 'http://localhost:5455')
      const query = url.searchParams.get('query') ?? ''
      if (query === 'topic') return SEARCH_RESPONSE
      // Even if a stale response echoed the prior query, mismatched query hits are rejected.
      return { ...SEARCH_RESPONSE, query: 'topic' }
    },
  } as never
  const search = await mount(mismatchedClient)
  try {
    await search.reach('topic')
    await search.until(() => search.options().length === 1, 'initial query hit is shown')

    await search.reach('zzz-no-matches-xyz')
    assert.equal(search.options().length, 0, 'prior hits clear immediately while debouncing a new query')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)) })
    assert.equal(search.options().length, 0, 'mismatched query response never bleeds into new query')
  } finally {
    await search.unmount()
  }
})
