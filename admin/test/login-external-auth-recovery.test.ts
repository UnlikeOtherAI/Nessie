import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'
import { initializeLocalization } from '../src/i18n/i18n'
import { catalogs } from './support/catalogs.js'
import { retireAppQueryClient } from './support/app-query-client.js'

await initializeLocalization()

// No cache time: a query the session provider drops while it is still observed
// would otherwise be collected on a five-minute timer that outlives the test.
const TEST_QUERY_OPTIONS = {
  mutations: { gcTime: Infinity },
  queries: { gcTime: Infinity, retry: false },
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/login',
})
const installDom = () => installLoginRecoveryDom(dom)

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

test('a browser Back return clears its pending SSO attempt and does not re-launch automatically', async () => {
  const restoreDom = installDom()
  const previousFetch = globalThis.fetch
  let authorizeRequests = 0

  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { AuthSessionProvider } = await import('../src/providers/AuthSessionProvider.js')
  const { ApiClientProvider } = await import('../src/providers/ApiClientProvider.js')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider.js')
  const { LocalizationProvider } = await import('../src/providers/LocalizationProvider.js')
  const { LoginPage } = await import('../src/pages/LoginPage.js')
  const {
    beginExternalAuth,
    clearPendingExternalAuth,
    readPendingExternalAuth,
  } = await import('../src/lib/pkce.js')

  // The production Vite transform injects the JSX runtime. Node's lightweight
  // tsx loader uses the classic transform for imported TSX modules.
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React

  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
    if (url.pathname === '/api/hosts/resolve') return jsonResponse({ kind: null })
    if (url.pathname === '/api/v1/identity/themes') return jsonResponse({ themes: [], organizationDefault: null,
      teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false })
    if (url.pathname === '/api/v1/identity/organizations/current') return jsonResponse(null)
    if (url.pathname === '/api/auth/me' || url.pathname === '/api/auth/refresh') {
      return new Response(null, { status: 401 })
    }
    if (url.pathname === '/api/auth/providers') {
      return jsonResponse([{
        autoRedirect: true,
        enabled: true,
        label: 'Sign in with SSO',
        providerId: 'uoa',
        type: 'uoa',
      }])
    }
    if (url.pathname === '/api/auth/providers/uoa/authorize') {
      authorizeRequests += 1
      return jsonResponse({ authorizeUrl: 'https://idp.example.test/authorize' })
    }
    return new Response('unexpected request', { status: 500 })
  }

  const queryClient = new QueryClient({ defaultOptions: TEST_QUERY_OPTIONS })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await beginExternalAuth({
      providerId: 'uoa',
      redirectUri: 'http://localhost:5455/login',
      theme: 'daylight',
    })
    assert.ok(readPendingExternalAuth())

    await act(async () => {
      root.render(
        h(
          QueryClientProvider,
          { client: queryClient },
          h(
            AuthSessionProvider,
            null,
            h(
              ApiClientProvider,
              null,
              h(ThemeProvider, null, h(LocalizationProvider, null, h(MemoryRouter, { initialEntries: ['/login'] }, h(LoginPage)))),
            ),
          ),
        ),
      )
    })
    await settle(act)

    // A restored document has an unfinished PKCE state, but it must remain on
    // the login page rather than automatically cycling back to the provider.
    assert.equal(authorizeRequests, 1)

    const returned = new dom.window.Event('pageshow')
    Object.defineProperty(returned, 'persisted', { value: true })
    await act(async () => {
      dom.window.dispatchEvent(returned)
    })
    await settle(act)

    assert.equal(readPendingExternalAuth(), null)
    const signInButton = () => Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes(catalogs['en-GB'].auth.login.getIn))
    const recoveryDeadline = Date.now() + 2_000
    while (!signInButton() && Date.now() < recoveryDeadline) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
    }
    assert.ok(signInButton(), `browser Back must restore sign-in: ${container.textContent}`)
    assert.equal(signInButton()?.disabled, false)
    assert.equal(authorizeRequests, 1, 'recovery must not automatically launch another authorization')
  } finally {
    await act(async () => root.unmount())
    queryClient.clear()
    await retireAppQueryClient()
    container.remove()
    clearPendingExternalAuth()
    globalThis.fetch = previousFetch
    restoreDom()
  }
})

test('a native SSO launch releases the login button after posting to the shell', async () => {
  const restoreDom = installDom()
  const previousFetch = globalThis.fetch
  const nativeWindow = dom.window as typeof dom.window & {
    ReactNativeWebView?: { postMessage: (data: string) => void }
  }
  const posted: string[] = []
  nativeWindow.ReactNativeWebView = { postMessage: (message) => posted.push(message) }

  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { AuthSessionProvider } = await import('../src/providers/AuthSessionProvider.js')
  const { ApiClientProvider } = await import('../src/providers/ApiClientProvider.js')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider.js')
  const { LocalizationProvider } = await import('../src/providers/LocalizationProvider.js')
  const { LoginPage } = await import('../src/pages/LoginPage.js')
  const { clearPendingExternalAuth } = await import('../src/lib/pkce.js')

  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
    if (url.pathname === '/api/hosts/resolve') return jsonResponse({ kind: null })
    if (url.pathname === '/api/v1/identity/themes') return jsonResponse({ themes: [], organizationDefault: null,
      teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false })
    if (url.pathname === '/api/v1/identity/organizations/current') return jsonResponse(null)
    if (url.pathname === '/api/auth/me' || url.pathname === '/api/auth/refresh') {
      return new Response(null, { status: 401 })
    }
    if (url.pathname === '/api/auth/providers') {
      return jsonResponse([{
        autoRedirect: false,
        enabled: true,
        label: 'Sign in with SSO',
        providerId: 'uoa',
        type: 'uoa',
      }])
    }
    if (url.pathname === '/api/auth/providers/uoa/authorize') {
      return jsonResponse({ authorizeUrl: 'https://idp.example.test/authorize' })
    }
    return new Response('unexpected request', { status: 500 })
  }

  const queryClient = new QueryClient({ defaultOptions: TEST_QUERY_OPTIONS })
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
            h(
              ApiClientProvider,
              null,
              h(ThemeProvider, null, h(LocalizationProvider, null, h(MemoryRouter, { initialEntries: ['/login'] }, h(LoginPage)))),
            ),
          ),
        ),
      )
    })
    await settle(act)

    const button = Array.from(container.querySelectorAll('button')).find(
      (element) => element.textContent === catalogs['en-GB'].auth.login.getIn,
    )
    assert.ok(button)
    await act(async () => {
      button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    await settle(act)

    const launches = posted.filter((message) => /"type":"nessie:external-auth"/.test(message))
    assert.equal(launches.length, 1)
    assert.equal(button.textContent, catalogs['en-GB'].auth.login.getIn)
    assert.equal(button.hasAttribute('disabled'), false)
  } finally {
    await act(async () => root.unmount())
    queryClient.clear()
    await retireAppQueryClient()
    container.remove()
    clearPendingExternalAuth()
    delete nativeWindow.ReactNativeWebView
    globalThis.fetch = previousFetch
    restoreDom()
  }
})

test('expired and malformed native callbacks settle silently to login without a failure alert', async () => {
  const restoreDom = installDom()
  const previousFetch = globalThis.fetch
  const nativeWindow = dom.window as typeof dom.window & {
    ReactNativeWebView?: { postMessage: (data: string) => void }
    __nessieExternalAuthCallback?: (url: string) => Promise<void>
  }
  nativeWindow.ReactNativeWebView = { postMessage: () => undefined }

  const React = await import('react')
  const { act, createElement: h, useEffect } = React
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { clearPendingExternalAuth } = await import('../src/lib/pkce.js')
  const { NATIVE_EXTERNAL_AUTH_EVENT } = await import('../src/lib/native-external-auth.js')
  const { AuthSessionProvider } = await import('../src/providers/AuthSessionProvider.js')
  const { ExternalAuthProvider } = await import('../src/providers/ExternalAuthProvider.js')
  const { useExternalAuthNavigation } = await import('../src/providers/external-auth-navigation.js')

  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
    if (url.pathname === '/api/hosts/resolve') return jsonResponse({ kind: null })
    if (url.pathname === '/api/v1/identity/themes') return jsonResponse({ themes: [], organizationDefault: null,
      teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false })
    if (url.pathname === '/api/v1/identity/organizations/current') return jsonResponse(null)
    if (url.pathname === '/api/auth/me' || url.pathname === '/api/auth/refresh') {
      return new Response(null, { status: 401 })
    }
    return new Response('unexpected request', { status: 500 })
  }

  const navigated: string[] = []
  const NativeNavigation = (): null => {
    const navigation = useExternalAuthNavigation()
    useEffect(() => navigation?.registerNavigate((path) => navigated.push(path)), [navigation])
    return null
  }
  const terminalEvents: unknown[] = []
  const onTerminal = (event: Event): void => {
    terminalEvents.push((event as CustomEvent<unknown>).detail)
  }
  dom.window.addEventListener(NATIVE_EXTERNAL_AUTH_EVENT, onTerminal)
  const queryClient = new QueryClient({ defaultOptions: TEST_QUERY_OPTIONS })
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
            h(ExternalAuthProvider, null, h(NativeNavigation)),
          ),
        ),
      )
    })
    await settle(act)

    const callback = nativeWindow.__nessieExternalAuthCallback
    assert.ok(callback)
    await act(async () => {
      await callback('nessie://auth/callback?code=expired')
      await callback('nessie://auth/not-a-callback?code=malformed')
    })
    await settle(act)

    assert.equal(container.querySelector('[role="alert"]'), null)
    assert.deepEqual(navigated, ['/login', '/login'])
    assert.deepEqual(terminalEvents, [
      { type: 'cancelled' },
      { type: 'cancelled' },
    ])
  } finally {
    await act(async () => root.unmount())
    queryClient.clear()
    container.remove()
    dom.window.removeEventListener(NATIVE_EXTERNAL_AUTH_EVENT, onTerminal)
    clearPendingExternalAuth()
    delete nativeWindow.ReactNativeWebView
    globalThis.fetch = previousFetch
    restoreDom()
  }
})

test('a back/forward restore retries a suspended session check instead of leaving the shell loading', async () => {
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
    if (url.pathname === '/api/auth/me') {
      meRequests += 1
      if (meRequests === 1) return new Promise<Response>(() => undefined)
      return new Response(null, { status: 401 })
    }
    if (url.pathname === '/api/auth/refresh') return new Response(null, { status: 401 })
    return new Response('unexpected request', { status: 500 })
  }

  const SessionState = () => h('output', { 'data-session-state': true }, useAuthSession().sessionState)
  const queryClient = new QueryClient({ defaultOptions: TEST_QUERY_OPTIONS })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(
        h(
          QueryClientProvider,
          { client: queryClient },
          h(AuthSessionProvider, null, h(SessionState)),
        ),
      )
    })
    await settle(act)
    assert.equal(container.querySelector('output')?.textContent, 'loading')

    const returned = new dom.window.Event('pageshow')
    Object.defineProperty(returned, 'persisted', { value: true })
    await act(async () => {
      dom.window.dispatchEvent(returned)
    })
    await settle(act)

    assert.equal(meRequests, 2)
    assert.equal(container.querySelector('output')?.textContent, 'unauthenticated')
  } finally {
    await act(async () => root.unmount())
    queryClient.clear()
    container.remove()
    globalThis.fetch = previousFetch
    restoreDom()
  }
})

test('a failed provider discovery explains the failure and lets the person retry', async () => {
  const restoreDom = installDom()
  const previousFetch = globalThis.fetch
  let providerRequests = 0
  let providersAvailable = false

  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { AuthSessionProvider } = await import('../src/providers/AuthSessionProvider.js')
  const { ApiClientProvider } = await import('../src/providers/ApiClientProvider.js')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider.js')
  const { LocalizationProvider } = await import('../src/providers/LocalizationProvider.js')
  const { LoginPage } = await import('../src/pages/LoginPage.js')

  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
    if (url.pathname === '/api/hosts/resolve') return jsonResponse({ kind: null })
    if (url.pathname === '/api/v1/identity/themes') return jsonResponse({ themes: [], organizationDefault: null,
      teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false })
    if (url.pathname === '/api/v1/identity/organizations/current') return jsonResponse(null)
    if (url.pathname === '/api/auth/me' || url.pathname === '/api/auth/refresh') {
      return new Response(null, { status: 401 })
    }
    if (url.pathname === '/api/auth/providers') {
      providerRequests += 1
      if (!providersAvailable) throw new Error('Network request failed')
      return jsonResponse([{
        autoRedirect: false,
        enabled: true,
        label: 'Sign in with SSO',
        providerId: 'uoa',
        type: 'uoa',
      }])
    }
    return new Response('unexpected request', { status: 500 })
  }

  const queryClient = new QueryClient({ defaultOptions: TEST_QUERY_OPTIONS })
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
            h(
              ApiClientProvider,
              null,
              h(ThemeProvider, null, h(LocalizationProvider, null, h(MemoryRouter, { initialEntries: ['/login'] }, h(LoginPage)))),
            ),
          ),
        ),
      )
    })
    await settle(act)

    assert.ok((container.textContent ?? '').includes(
      catalogs['en-GB'].auth.login.loadOptionsFailed,
    ))
    assert.doesNotMatch(container.textContent ?? '', /Loading providers/)
    const failedRequestCount = providerRequests
    const retry = Array.from(container.querySelectorAll('button')).find(
      (element) => element.textContent === catalogs['en-GB'].auth.login.retryOptions,
    )
    assert.ok(retry)

    providersAvailable = true
    await act(async () => {
      retry.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    await settle(act)

    assert.equal(providerRequests, failedRequestCount + 1)
    assert.ok((container.textContent ?? '').includes(catalogs['en-GB'].auth.login.getIn))
  } finally {
    await act(async () => root.unmount())
    queryClient.clear()
    await retireAppQueryClient()
    container.remove()
    globalThis.fetch = previousFetch
    restoreDom()
  }
})

test('cancelled native sign-in stays silent and a real failure renders once on native /login', async () => {
  const restoreDom = installDom()
  const previousFetch = globalThis.fetch
  const nativeWindow = dom.window as typeof dom.window & {
    ReactNativeWebView?: { postMessage: (data: string) => void }
    __nessieExternalAuthCallback?: (url: string) => Promise<void>
  }
  nativeWindow.ReactNativeWebView = { postMessage: () => undefined }

  const React = await import('react')
  const { act, createElement: h, useEffect } = React
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { AuthSessionProvider } = await import('../src/providers/AuthSessionProvider.js')
  const { ApiClientProvider } = await import('../src/providers/ApiClientProvider.js')
  const { ExternalAuthProvider } = await import('../src/providers/ExternalAuthProvider.js')
  const { useExternalAuthNavigation } = await import('../src/providers/external-auth-navigation.js')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider.js')
  const { LocalizationProvider } = await import('../src/providers/LocalizationProvider.js')
  const { LoginPage } = await import('../src/pages/LoginPage.js')
  const { beginExternalAuth, clearPendingExternalAuth } = await import('../src/lib/pkce.js')

  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
    if (url.pathname === '/api/hosts/resolve') return jsonResponse({ kind: null })
    if (url.pathname === '/api/v1/identity/themes') return jsonResponse({ themes: [], organizationDefault: null,
      teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false })
    if (url.pathname === '/api/v1/identity/organizations/current') return jsonResponse(null)
    if (url.pathname === '/api/auth/me' || url.pathname === '/api/auth/refresh') {
      return new Response(null, { status: 401 })
    }
    if (url.pathname === '/api/auth/providers') {
      return jsonResponse([{
        autoRedirect: false, enabled: true, label: 'Sign in with SSO', providerId: 'uoa', type: 'uoa',
      }])
    }
    if (url.pathname === '/api/auth/providers/uoa/authorize') {
      return jsonResponse({ authorizeUrl: 'https://idp.example.test/authorize' })
    }
    if (url.pathname === '/api/auth/accounts') return jsonResponse({ accounts: [] })
    return new Response('unexpected request', { status: 500 })
  }

  const NativeNavigation = (): null => {
    const navigation = useExternalAuthNavigation()
    useEffect(() => navigation?.registerNavigate(() => undefined), [navigation])
    return null
  }
  const queryClient = new QueryClient({ defaultOptions: TEST_QUERY_OPTIONS })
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
            h(
              ExternalAuthProvider,
              null,
              h(NativeNavigation),
              h(
                ApiClientProvider,
                null,
                h(ThemeProvider, null, h(LocalizationProvider, null, h(MemoryRouter, { initialEntries: ['/login'] }, h(LoginPage)))),
              ),
            ),
          ),
        ),
      )
    })
    await settle(act)

    const callback = nativeWindow.__nessieExternalAuthCallback
    assert.ok(callback)

    const cancelledLaunch = await beginExternalAuth({
      providerId: 'uoa',
      redirectUri: 'nessie://auth/callback',
      theme: 'daylight',
    })
    await act(async () => {
      await callback(`nessie://auth/callback?error=access_denied&state=${encodeURIComponent(cancelledLaunch.state)}`)
    })
    await settle(act)
    assert.equal(container.querySelectorAll('[role="alert"]').length, 0, 'cancellation must not show an alert')

    const failedLaunch = await beginExternalAuth({
      providerId: 'uoa',
      redirectUri: 'nessie://auth/callback',
      theme: 'daylight',
    })
    await act(async () => {
      await callback(`nessie://auth/callback?error=server_error&state=${encodeURIComponent(failedLaunch.state)}`)
    })
    await settle(act)
    const alerts = container.querySelectorAll('[role="alert"]')
    assert.equal(alerts.length, 1, 'native /login must not duplicate the failure alert')
    assert.equal(alerts[0]?.textContent, catalogs['en-GB'].auth.externalAuth.failed)
  } finally {
    await act(async () => root.unmount())
    queryClient.clear()
    await retireAppQueryClient()
    container.remove()
    clearPendingExternalAuth()
    delete nativeWindow.ReactNativeWebView
    globalThis.fetch = previousFetch
    restoreDom()
  }
})

test('LoginPage explains a session that ended mid-use, stays silent for a signed-out device, and never launches the provider itself', async () => {
  const restoreDom = installDom()
  const previousFetch = globalThis.fetch
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider } = await import('../src/providers/ApiClientProvider.js')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider.js')
  const { LocalizationProvider } = await import('../src/providers/LocalizationProvider.js')
  const { LoginPage } = await import('../src/pages/LoginPage.js')
  const { readPendingExternalAuth } = await import('../src/lib/pkce.js')

  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
    if (url.pathname === '/api/hosts/resolve') return jsonResponse({ kind: null })
    if (url.pathname === '/api/v1/identity/themes') return jsonResponse({ themes: [], organizationDefault: null,
      teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false })
    if (url.pathname === '/api/v1/identity/organizations/current') return jsonResponse(null)
    if (url.pathname === '/api/auth/providers') {
      return jsonResponse([{
        autoRedirect: false, enabled: true, label: 'Sign in with SSO', providerId: 'uoa', type: 'uoa',
      }])
    }
    if (url.pathname === '/api/auth/accounts') return jsonResponse({ accounts: [] })
    return new Response('unexpected request', { status: 500 })
  }

  const cases = [
    { expected: catalogs['en-GB'].auth.login.accessUnverified, reason: 'access-unverified' as const },
    { expected: null, reason: 'device-signed-out' as const },
    { expected: catalogs['en-GB'].auth.login.accessDeactivated, reason: 'access-deactivated' as const },
    { expected: catalogs['en-GB'].auth.login.membershipEnded, reason: 'membership-ended' as const },
  ]

  try {
    for (const entry of cases) {
      const queryClient = new QueryClient({ defaultOptions: TEST_QUERY_OPTIONS })
      const container = dom.window.document.createElement('div')
      dom.window.document.body.appendChild(container)
      const root = createRoot(container)
      const session = {
        me: null,
        readCurrentAccountSlot: () => null,
        readCurrentSessionScope: () => null,
        readCurrentToken: () => null,
        readCurrentUserId: () => null,
        refreshAccessToken: async () => null,
        sessionMode: 'renewable',
        sessionState: 'unauthenticated',
        signedOutReason: entry.reason,
        startupSettled: true,
        token: null,
      }
      try {
        await act(async () => {
          root.render(
            h(
              QueryClientProvider,
              { client: queryClient },
              h(
                AuthSessionContext.Provider,
                { value: session as never },
                h(
                  ApiClientProvider,
                  null,
                  h(ThemeProvider, null, h(LocalizationProvider, null, h(MemoryRouter, { initialEntries: ['/login'] }, h(LoginPage)))),
                ),
              ),
            ),
          )
        })
        await settle(act)
        const notice = container.querySelector('.signin-notice')?.textContent ?? null
        assert.equal(notice, entry.expected, `signedOutReason=${entry.reason}`)
        // The person's own press is what opens the provider; nothing started one.
        assert.equal(readPendingExternalAuth(), null, `no sign-in launched for ${entry.reason}`)
      } finally {
        await act(async () => root.unmount())
        queryClient.clear()
        container.remove()
      }
    }
  } finally {
    await retireAppQueryClient()
    globalThis.fetch = previousFetch
    restoreDom()
  }
})
