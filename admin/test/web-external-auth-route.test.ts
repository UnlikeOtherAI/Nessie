import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import { initializeTestLocalization } from './support/localization-assertions.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'

const settle = async (act: (callback: () => Promise<void>) => Promise<void>): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

test('a callback that has not finished offers the way back to the sign-in page once it has run long', async () => {
  await initializeTestLocalization()
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    pretendToBeVisual: true, url: 'https://app.example/login?code=spent&state=state',
  })
  // The stage's clock, driven by hand.
  let timers: Array<{ at: number; callback: () => void; id: number }> = []
  let nextTimer = 1
  dom.window.setTimeout = ((callback: () => void, delay = 0) => {
    const id = nextTimer++
    timers.push({ at: delay, callback, id })
    return id
  }) as unknown as typeof dom.window.setTimeout
  dom.window.clearTimeout = ((id: number) => {
    timers = timers.filter((timer) => timer.id !== id)
  }) as unknown as typeof dom.window.clearTimeout
  const values = { document: dom.window.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true, navigator: dom.window.navigator, window: dom.window }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const React = await import('react')
  const { act, createElement: h } = React
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  const { createRoot } = await import('react-dom/client')
  const { createMemoryRouter, RouterProvider } = await import('react-router-dom')
  const { LoginRoute } = await import('../src/pages/LoginRoute.js')
  const { EntryStageProvider } = await import('../src/providers/EntryStageProvider.js')
  const { ENTRY_STAGE_SLOW_MS } = await import('../src/components/overlays/EntryStageSurface.js')
  const { clearPendingExternalAuth } = await import('../src/lib/pkce.js')
  clearPendingExternalAuth()
  const router = createMemoryRouter([{ path: '/login', element: h(LoginRoute) }],
    { initialEntries: ['/login?code=spent&state=state'] })
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    // A reloaded callback: the code was exchanged by the document before, so
    // nothing here will ever finish it.
    await act(async () => root.render(h(EntryStageProvider, null, h(RouterProvider, { router }))))
    const card = dom.window.document.querySelector('.entry-stage')
    assert.ok(card)
    assert.equal(card.querySelector('a, button'), null, 'an ordinary wait shows no way out')
    for (const timer of timers.filter((candidate) => candidate.at <= ENTRY_STAGE_SLOW_MS)) {
      timers = timers.filter((candidate) => candidate !== timer)
      await act(async () => timer.callback())
    }
    const again = card.querySelector('a')
    assert.equal(again?.textContent, 'Try again')
    assert.equal(again?.getAttribute('href'), '/login', 'the sign-in address without the spent code')
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})

test('a web callback completes on /login behind the one waiting card', async () => {
  await initializeTestLocalization()
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.example/login?code=flow&state=state',
  })
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    navigator: dom.window.navigator,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }

  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { createMemoryRouter, RouterProvider } = await import('react-router-dom')
  const { LoginRoute } = await import('../src/pages/LoginRoute.js')
  const { EntryStageProvider } = await import('../src/providers/EntryStageProvider.js')
  const { beginExternalAuth, clearPendingExternalAuth } = await import('../src/lib/pkce.js')
  clearPendingExternalAuth()
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React

  const router = createMemoryRouter([
    { path: '/before', element: h('p', null, 'Before sign-in') },
    { path: '/login', element: h(LoginRoute) },
  ], {
    initialEntries: ['/before', '/login?code=flow&state=state'],
    initialIndex: 1,
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const previousFetch = globalThis.fetch

  try {
    const session = { me: { user: { id: 'user-a' }, uoaTeams: [
      { organizationId: 'old', teamId: 'source', label: 'Previous team', active: true },
      { organizationId: 'other', teamId: 'design', label: 'Wrong organisation', active: false },
      { organizationId: 'acme', teamId: 'design', label: 'Design', active: false },
    ] } } as AuthSessionContextValue
    await act(async () => root.render(
      h(AuthSessionContext.Provider, { value: session },
        h(EntryStageProvider, null, h(RouterProvider, { router }))),
    ))
    await settle(act)

    // No in-app redirect: the provider's /login callback stays where it is,
    // and the form is not mounted while it completes.
    assert.equal(router.state.location.pathname, '/login')
    assert.equal(router.state.location.search, '?code=flow&state=state')
    assert.match(container.textContent ?? '', /Opening your team…/)
    assert.ok(container.querySelector('.team-opening__card'), 'the one waiting surface')
    assert.equal(container.querySelector('.team-opening__card h1'), null, 'a plain sign-in names no team')
    assert.doesNotMatch(container.textContent ?? '', /The European Slack alternative for an AI world/)
    assert.doesNotMatch(container.textContent ?? '', /Sign in with SSO/)

    await act(async () => { await router.navigate(-1) })
    await settle(act)
    assert.equal(router.state.location.pathname, '/before')

    // A fresh tenant login has a validated return but no existing source
    // session/targetTeam discriminant. It still belongs to the same opening.
    dom.window.sessionStorage.setItem('nessie.tenant-return', 'https://acme.nessie.works/design/channels')
    await act(async () => { await router.navigate('/login?code=tenant-flow&state=tenant-state') })
    await settle(act)
    assert.equal(router.state.location.pathname, '/login')
    assert.match(container.textContent ?? '', /Opening your team…/)
    assert.equal(container.querySelectorAll('button').length, 0)
    assert.equal(container.querySelector('.team-opening__card h1'), null, 'a return alone supplies no team name')

    await act(async () => { await router.navigate('/before') })
    dom.window.sessionStorage.removeItem('nessie.tenant-return')
    globalThis.fetch = async () => Response.json({ data: { authorizeUrl: 'https://identity.example/auth' } })
    await beginExternalAuth({ origin: 'https://app.example', providerId: 'uoa', redirectUri: 'https://app.example/login',
      sourceUserId: 'user-a', targetTeam: { organizationId: 'acme', teamId: 'design' }, teamHint: 'design', theme: 'light' })
    await act(async () => { await router.navigate('/login?code=recovery-flow&state=recovery-state') })
    await settle(act)
    assert.match(container.textContent ?? '', /Opening your team…/)
    assert.equal(container.querySelector('.team-opening__card h1')?.textContent, 'Design')
    assert.doesNotMatch(container.textContent ?? '', /Previous team|Wrong organisation/)
  } finally {
    globalThis.fetch = previousFetch
    clearPendingExternalAuth()
    await act(async () => root.unmount())
    container.remove()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
