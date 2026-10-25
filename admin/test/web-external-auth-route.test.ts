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

test('web callbacks keep ordinary sign-in completion separate from continuous team opening', async () => {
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
  const { ExternalAuthCompletionPage } = await import(
    '../src/pages/ExternalAuthCompletionPage.js'
  )
  const { LoginRoute } = await import('../src/pages/LoginRoute.js')
  const { beginExternalAuth, clearPendingExternalAuth } = await import('../src/lib/pkce.js')
  clearPendingExternalAuth()
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React

  const router = createMemoryRouter([
    { path: '/before', element: h('p', null, 'Before sign-in') },
    { path: '/login', element: h(LoginRoute) },
    { path: '/login/completing', element: h(ExternalAuthCompletionPage) },
  ], {
    initialEntries: ['/before', '/login?code=flow&state=state'],
    initialIndex: 1,
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const previousFetch = globalThis.fetch

  try {
    const session = { me: { uoaTeams: [
      { organizationId: 'old', teamId: 'source', label: 'Previous team', active: true },
      { organizationId: 'other', teamId: 'design', label: 'Wrong organisation', active: false },
      { organizationId: 'acme', teamId: 'design', label: 'Design', active: false },
    ] } } as AuthSessionContextValue
    await act(async () => root.render(
      h(AuthSessionContext.Provider, { value: session }, h(RouterProvider, { router })),
    ))
    await settle(act)

    assert.equal(router.state.location.pathname, '/login/completing')
    assert.equal(router.state.location.search, '?code=flow&state=state')
    assert.match(container.textContent ?? '', /Finishing sign-in…/)
    assert.match(container.textContent ?? '', /Connecting to Nessie…/)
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
    assert.equal(router.state.location.pathname, '/login/completing')
    assert.match(container.textContent ?? '', /Opening your team…/)
    assert.doesNotMatch(container.textContent ?? '', /Finishing sign-in|Connecting to Nessie|Secure sign-in/)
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
    assert.doesNotMatch(container.textContent ?? '', /Finishing sign-in|Connecting to Nessie/)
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
