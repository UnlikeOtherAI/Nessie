import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import { initializeLocalization } from '../src/i18n/i18n'
import { catalogs } from './support/catalogs.js'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context'
import { retireAppQueryClient } from './support/app-query-client.js'
import { shellBootFixture } from '../e2e/navigation/shell-boot-fixture.mjs'
import { makeMe } from '../e2e/live-entitlements/data'

await initializeLocalization()

const FENCE_KEY = 'nessie.admin.ambient-refresh-blocked'
const TOKEN_KEY = 'nessie.admin.token'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/login',
})

const installDom = () => {
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    CustomEvent: dom.window.CustomEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    localStorage: dom.window.localStorage,
    navigator: dom.window.navigator,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

const jsonResponse = (data: unknown): Response => new Response(
  JSON.stringify({ data }),
  { headers: { 'content-type': 'application/json' }, status: 200 },
)

const settle = async (act: (callback: () => Promise<void>) => Promise<void>): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const me = makeMe()
me.auth = { ...me.auth, providerId: 'uoa', providerType: 'uoa' }

const storeRenewableBearer = (token: string): void => {
  dom.window.localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'renewable', token }))
  dom.window.localStorage.setItem(TOKEN_KEY, token)
}

test('a fenced startup beside a usable bearer shows the sign-in screen and says why', async () => {
  const restoreDom = installDom()
  const previousFetch = globalThis.fetch
  const sessionRequests: string[] = []

  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { AuthSessionProvider, useAuthSession } = await import('../src/providers/AuthSessionProvider.js')
  const { ApiClientProvider } = await import('../src/providers/ApiClientProvider.js')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider.js')
  const { LocalizationProvider } = await import('../src/providers/LocalizationProvider.js')
  const { LoginPage } = await import('../src/pages/LoginPage.js')

  ;(globalThis as typeof globalThis & { React: typeof React }).React = React

  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
    if (url.pathname === '/api/auth/me' || url.pathname === '/api/auth/refresh' || url.pathname === '/api/shell/boot') {
      sessionRequests.push(url.pathname)
      // The bearer is one the server still honours.
      return url.pathname === '/api/shell/boot' ? jsonResponse(shellBootFixture(me))
        : url.pathname === '/api/auth/me' ? jsonResponse(me) : new Response(null, { status: 401 })
    }
    if (url.pathname === '/api/auth/providers') {
      return jsonResponse([{
        autoRedirect: false, enabled: true, label: 'Sign in with SSO', providerId: 'uoa', type: 'uoa',
      }])
    }
    if (url.pathname === '/api/auth/accounts') return jsonResponse({ accounts: [] })
    return new Response('unexpected request', { status: 500 })
  }

  // What a sign-in that never reopened the fence left on the device.
  dom.window.localStorage.clear()
  storeRenewableBearer('saved-bearer')
  dom.window.localStorage.setItem(FENCE_KEY, '1')

  const firstStates: string[] = []
  const SessionState = () => {
    const { sessionState } = useAuthSession()
    firstStates.push(sessionState)
    return h('output', null, sessionState)
  }
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity }, queries: { gcTime: Infinity, retry: false } },
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(
        h(
          QueryClientProvider,
          { client: queryClient },
          h(
            AuthSessionProvider,
            null,
            h(SessionState),
            h(
              ApiClientProvider,
              null,
              h(ThemeProvider, null, h(LocalizationProvider, null, h(MemoryRouter, null, h(LoginPage)))),
            ),
          ),
        ),
      )
    })
    await settle(act)

    // Signed out from the very first render — the shell's "Loading team…" is
    // what `loading` draws, and nothing was ever going to end it.
    assert.equal(firstStates[0], 'unauthenticated')
    assert.equal(container.querySelector('output')?.textContent, 'unauthenticated')
    assert.ok((container.textContent ?? '').includes(catalogs['en-GB'].auth.login.deviceSignedOut))
    assert.ok((container.textContent ?? '').includes(catalogs['en-GB'].auth.login.getIn))

    // The fence held: nothing was restored and no refresh cookie was spent.
    assert.deepEqual(sessionRequests, [])
    // The bearer that could not renew is gone; the fence waits for a sign-in.
    assert.equal(dom.window.localStorage.getItem(TOKEN_KEY), null)
    assert.equal(dom.window.localStorage.getItem(FENCE_KEY), '1')
  } finally {
    await act(async () => root.unmount())
    queryClient.clear()
    await retireAppQueryClient()
    container.remove()
    dom.window.localStorage.clear()
    globalThis.fetch = previousFetch
    restoreDom()
  }
})

test('a one-off login code reopens the fence, so the next page load restores its session', async () => {
  const restoreDom = installDom()
  const previousFetch = globalThis.fetch
  let meRequests = 0

  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { AuthSessionProvider, useAuthSession } = await import('../src/providers/AuthSessionProvider.js')

  ;(globalThis as typeof globalThis & { React: typeof React }).React = React

  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
    if (url.pathname === '/api/auth/debug-login/redeem') return jsonResponse({ me, token: 'redeemed-bearer' })
    if (url.pathname === '/api/shell/boot') {
      meRequests += 1
      return jsonResponse(shellBootFixture(me))
    }
    if (url.pathname === '/api/auth/refresh') return new Response(null, { status: 401 })
    return new Response('unexpected request', { status: 500 })
  }

  // Signed out on this device earlier: fenced, nothing saved.
  dom.window.localStorage.clear()
  dom.window.localStorage.setItem(FENCE_KEY, '1')

  let session!: AuthSessionContextValue
  const SessionState = () => {
    session = useAuthSession()
    return h('output', null, session.sessionState)
  }
  const mount = () => {
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { gcTime: Infinity }, queries: { gcTime: Infinity, retry: false } },
    })
    const container = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(container)
    const root = createRoot(container)
    return {
      container,
      render: () => act(async () => {
        root.render(h(QueryClientProvider, { client: queryClient }, h(AuthSessionProvider, null, h(SessionState))))
      }),
      unmount: async () => {
        await act(async () => root.unmount())
        queryClient.clear()
        container.remove()
      },
    }
  }

  const first = mount()
  let reloaded: ReturnType<typeof mount> | null = null
  try {
    await first.render()
    await settle(act)
    assert.equal(first.container.querySelector('output')?.textContent, 'unauthenticated')

    await act(async () => {
      await session.redeemLoginCode('a'.repeat(43))
    })
    await settle(act)

    assert.equal(first.container.querySelector('output')?.textContent, 'authenticated')
    assert.equal(dom.window.localStorage.getItem(TOKEN_KEY), 'redeemed-bearer')
    // The sign-in applied, so the fence it was made behind is gone with it.
    assert.equal(dom.window.localStorage.getItem(FENCE_KEY), null)

    // Reload: the stored session is restored instead of idling behind the fence.
    await first.unmount()
    reloaded = mount()
    await reloaded.render()
    await settle(act)

    assert.equal(meRequests, 2, 'explicit sign-in and reload each prepare boot')
    assert.equal(reloaded.container.querySelector('output')?.textContent, 'authenticated')
    assert.equal(session.signedOutReason, null)
  } finally {
    await (reloaded ?? first).unmount()
    dom.window.localStorage.clear()
    globalThis.fetch = previousFetch
    restoreDom()
  }
})


test('explicit sign-in retires a held startup read or renewal and ignores its late response', { timeout: 10_000 }, async () => {
  const restoreDom = installDom()
  const previousFetch = globalThis.fetch
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { AuthSessionProvider, useAuthSession } = await import('../src/providers/AuthSessionProvider.js')
  try {
    for (const held of ['me', 'refresh']) {
      dom.window.localStorage.clear()
      const oldToken = held === 'me' ? 'saved-bearer'
        : Buffer.from('{}').toString('base64url') + '.' + Buffer.from('{"exp":1}').toString('base64url') + '.test'
      storeRenewableBearer(oldToken)
      let release!: () => void
      const responseGate = new Promise<void>(resolve => { release = resolve })
      let heldRequests = 0
      globalThis.fetch = async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
        if ((held === 'me' && url.pathname === '/api/shell/boot'
          && new Headers(init?.headers).get('authorization') === `Bearer ${oldToken}`)
          || (held === 'refresh' && url.pathname === '/api/auth/refresh')) {
          heldRequests += 1
          await responseGate
          return jsonResponse(held === 'me' ? shellBootFixture(me) : { me, token: 'late-bearer' })
        }
        if (url.pathname === '/api/shell/boot') return jsonResponse(shellBootFixture(me))
        if (url.pathname === '/api/auth/session') return jsonResponse({ me, token: 'new-bearer', accountSlot: 'new-slot' })
        if (url.pathname === '/api/auth/accounts') return jsonResponse({ accounts: [] })
        return new Response('unexpected request', { status: 500 })
      }
      let session!: AuthSessionContextValue
      const Harness = () => { session = useAuthSession(); return null }
      const queryClient = new QueryClient({ defaultOptions: {
        queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
      } })
      const container = dom.window.document.createElement('div')
      dom.window.document.body.appendChild(container)
      const root = createRoot(container)
      try {
        await act(async () => root.render(h(QueryClientProvider, { client: queryClient },
          h(AuthSessionProvider, null, h(Harness)))))
        await settle(act)
        assert.equal(heldRequests, 1)
        assert.equal(session.startupSettled, false)
        await act(async () => session.restartSignIn())
        assert.equal(session.sessionState, 'unauthenticated')
        assert.equal(session.startupSettled, true)
        assert.equal(dom.window.localStorage.getItem(FENCE_KEY), '1')
        assert.equal(dom.window.localStorage.getItem(TOKEN_KEY), null)
        await act(async () => { await session.login({ providerId: 'uoa', code: 'new-code', codeVerifier: 'new-verifier',
          redirectUri: 'https://nessie.works/login' }) })
        assert.equal(session.token, 'new-bearer')
        assert.equal(session.sessionState, 'authenticated')
        assert.equal(dom.window.localStorage.getItem(FENCE_KEY), null)
        await act(async () => release())
        await settle(act)
        assert.equal(session.token, 'new-bearer', held + ' cannot replace the explicit sign-in')
        assert.equal(session.sessionState, 'authenticated')
      } finally {
        release()
        await act(async () => root.unmount())
        queryClient.clear()
        container.remove()
      }
    }
  } finally {
    await retireAppQueryClient()
    dom.window.localStorage.clear()
    globalThis.fetch = previousFetch
    restoreDom()
  }
})
