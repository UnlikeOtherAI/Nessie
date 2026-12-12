import assert from 'node:assert/strict'
import test from 'node:test'

import type { ApiClient } from '@nessie/client-core'
import type { AppConnectionSummaryRecord, AppSummaryRecord } from '@nessie/schemas'
import { JSDOM } from 'jsdom'

const app: AppSummaryRecord = {
  aliases: [],
  appSource: 'nessie',
  authMethod: 'oauth2',
  categories: ['development'],
  connectionCount: 1,
  displayName: 'KiloSupport',
  distribution: 'remote',
  featured: false,
  featuredOrder: null,
  iconUrl: null,
  id: '11111111-1111-1111-1111-111111111111',
  locked: false,
  managedByIntegration: false,
  name: 'kilo-support',
  primaryCategory: 'development',
  promptCount: null,
  resourceCount: null,
  shortDescription: 'Support API',
  slug: 'kilo-support',
  state: 'auth_expired',
  tags: [],
  toolCount: null,
  trustLevel: 'verified',
  vendor: 'KiloMayo',
}

const connection: AppConnectionSummaryRecord = {
  canDisconnect: false,
  canReconnect: true,
  canRefreshCapabilities: false,
  displayName: 'Just me',
  errorMessage: 'The sign-in for KiloSupport is no longer valid. Reconnect to keep using it.',
  id: '22222222-2222-2222-2222-222222222222',
  lastConnectedAt: null,
  scopeId: '33333333-3333-3333-3333-333333333333',
  scopeType: 'user',
  status: 'expired',
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/admin/apps/kilo-support',
})

const installDom = () => {
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    EventTarget: dom.window.EventTarget,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    navigator: dom.window.navigator,
    Node: dom.window.Node,
    sessionStorage: dom.window.sessionStorage,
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

// Install DOM globals before loading react-dom/client so React enables DOM input events.
const restoreFileDom = installDom()
test.after(() => restoreFileDom())

const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { ApiClientProvider } = await import('@nessie/client-core')

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const { AppAudienceDialog } = await import('../src/components/features/apps/AppAudienceDialog.js')
const { AppConnectDialog } = await import('../src/components/features/apps/AppConnectDialog.js')
const { useConnectApp } = await import('../src/facades/apps/connect-hooks.js')
const { appKeys } = await import('../src/facades/apps/keys.js')

const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

test('expired-account recovery calls the existing row endpoint and never starts a new connection', async () => {
  const restoreDom = () => undefined
  const calls: Array<{ body: unknown; path: string }> = []
  const apiClient = {
    delete: async () => undefined,
    get: async () => [],
    patch: async () => undefined,
    post: async (path: string, body: unknown) => {
      calls.push({ body, path })
      return { connectionId: connection.id, status: 'connected' }
    },
    put: async () => undefined,
  } as unknown as ApiClient
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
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
            ApiClientProvider,
            { client: apiClient },
            h(AppConnectDialog, {
              app,
              onClose: () => undefined,
              open: true,
              reconnectConnection: connection,
            }),
          ),
        ),
      )
    })
    await settle()

    assert.deepEqual(calls, [{
      body: {},
      path: `/api/v1/integrations/app-connections/${connection.id}/reconnect`,
    }])
  } finally {
    await act(async () => root.unmount())
    container.remove()
    queryClient.clear()
    restoreDom()
  }
})

test('failed Connect refreshes cached account status after a persisted probe failure', async () => {
  const restoreDom = () => undefined
  const apiClient = {
    post: async () => { throw new Error('probe failed') },
  } as unknown as ApiClient
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  const detailKey = appKeys.detail(app.slug ?? app.id)
  queryClient.setQueryData(detailKey, app)
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  let connect: ReturnType<typeof useConnectApp> | null = null
  const HookOwner = () => {
    connect = useConnectApp(app.slug ?? app.id)
    return null
  }

  try {
    await act(async () => root.render(
      h(QueryClientProvider, { client: queryClient },
        h(ApiClientProvider, { client: apiClient }, h(HookOwner))),
    ))
    await assert.rejects(async () => {
      await act(async () => {
        await connect!.mutateAsync({ scopeType: 'user' })
      })
    }, /probe failed/)
    assert.equal(queryClient.getQueryState(detailKey)?.isInvalidated, true)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    queryClient.clear()
    restoreDom()
  }
})

const setInputValue = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

test('ordinary key app shows account label and verifies saved key via reconnect { verify: true } without re-connecting', async () => {
  const restoreDom = () => undefined
  const calls: Array<{ body: unknown; path: string }> = []
  const createdId = '44444444-4444-4444-4444-444444444444'
  const keyApp: AppSummaryRecord = {
    ...app,
    authMethod: 'api_key',
    connectionCount: 0,
    state: 'available',
  }
  const apiClient = {
    delete: async () => undefined,
    get: async () => [],
    patch: async () => undefined,
    post: async (path: string, body: unknown) => {
      calls.push({ body, path })
      if (path === `/api/v1/integrations/apps/${keyApp.slug}/connect`) {
        return { connectionId: createdId, status: 'needs_secret' }
      }
      if (path === `/api/v1/integrations/mcp/instances/${createdId}/secret`) {
        return { ok: true }
      }
      if (path === `/api/v1/integrations/app-connections/${createdId}/reconnect`) {
        return { connectionId: createdId, status: 'connected' }
      }
      throw new Error(`Unexpected POST ${path}`)
    },
    put: async () => undefined,
  } as unknown as ApiClient
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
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
            ApiClientProvider,
            { client: apiClient },
            h(AppConnectDialog, {
              app: keyApp,
              onClose: () => undefined,
              open: true,
              reconnectConnection: null,
            }),
          ),
        ),
      )
    })
    await settle()

    const labelInput = dom.window.document.querySelector('[data-testid="app-connect-account-label"]') as HTMLInputElement | null
    assert.ok(labelInput, 'expected account label input on an ordinary app')
    await setInputValue(labelInput, 'Billing')

    const confirmBtn = dom.window.document.querySelector('[data-testid="app-connect-confirm"]') as HTMLButtonElement | null
    assert.ok(confirmBtn, 'expected confirm connect button')
    await act(async () => { confirmBtn.click() })
    await settle()

    assert.deepEqual(calls[0], {
      body: { accountLabel: 'Billing', scopeType: 'user' },
      path: `/api/v1/integrations/apps/${keyApp.slug}/connect`,
    })

    // Click the prompt button inside ConnectProgress to open AppSecretDialog.
    const addKeyBtn = [...dom.window.document.querySelectorAll('button')]
      .find((btn) => btn.className.includes('admin-button-secondary') && btn.className.includes('admin-button-compact'))
    assert.ok(addKeyBtn, 'expected button to open key entry dialog')
    await act(async () => { addKeyBtn.click() })
    await settle()

    const secretInput = dom.window.document.querySelector('input[type="password"]') as HTMLInputElement | null
    assert.ok(secretInput, 'expected password input in AppSecretDialog')
    await setInputValue(secretInput, 'sk-billing-secret')

    const submitBtn = dom.window.document.querySelector('form button[type="submit"]') as HTMLButtonElement | null
    assert.ok(submitBtn, 'expected submit button in AppSecretDialog')
    await act(async () => { submitBtn.click() })
    await settle()

    assert.deepEqual(calls, [
      { body: { accountLabel: 'Billing', scopeType: 'user' }, path: `/api/v1/integrations/apps/${keyApp.slug}/connect` },
      { body: { secret: 'sk-billing-secret', shared: false }, path: `/api/v1/integrations/mcp/instances/${createdId}/secret` },
      { body: { verify: true }, path: `/api/v1/integrations/app-connections/${createdId}/reconnect` },
    ])
  } finally {
    await act(async () => root.unmount())
    container.remove()
    queryClient.clear()
    restoreDom()
  }
})

test('AppAudienceDialog initializes and submits edited accountLabel', async () => {
  const restoreDom = () => undefined
  const puts: Array<{ body: unknown; path: string }> = []
  let closed = false
  const apiClient = {
    delete: async () => undefined,
    get: async () => [],
    patch: async () => undefined,
    post: async () => undefined,
    put: async (path: string, body: unknown) => {
      puts.push({ body, path })
      return { connectionId: connection.id, scopeType: 'user', scopeId: connection.scopeId, accountLabel: 'Finance' }
    },
  } as unknown as ApiClient
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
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
            ApiClientProvider,
            { client: apiClient },
            h(AppAudienceDialog, {
              connection: { ...connection, accountLabel: 'Billing', displayName: 'Billing · Just me' },
              onClose: () => { closed = true },
            }),
          ),
        ),
      )
    })
    await settle()

    const labelInput = dom.window.document.querySelector('[data-testid="app-audience-account-label"]') as HTMLInputElement | null
    assert.ok(labelInput, 'expected account label field in AppAudienceDialog')
    assert.equal(labelInput.value, 'Billing')
    await setInputValue(labelInput, 'Finance')

    const saveBtn = dom.window.document.querySelector('button.admin-button-primary') as HTMLButtonElement | null
    assert.ok(saveBtn, 'expected primary Save button in AppAudienceDialog')
    await act(async () => { saveBtn.click() })
    await settle()

    assert.equal(closed, true)
    assert.deepEqual(puts, [{
      body: { accountLabel: 'Finance', scopeType: 'user' },
      path: `/api/v1/integrations/app-connections/${connection.id}/audience`,
    }])
  } finally {
    await act(async () => root.unmount())
    container.remove()
    queryClient.clear()
    restoreDom()
  }
})

test('non-admin member reconnecting shared key app cannot toggle Shared, and Cancel during OAuth reconnect closes without looping', async () => {
  const keyApp: AppSummaryRecord = {
    ...app,
    authMethod: 'api_key',
    connectionCount: 1,
    state: 'connecting',
  }
  const teamConnection: AppConnectionSummaryRecord = {
    ...connection,
    canDisconnect: false,
    canReconnect: true,
    displayName: 'Everyone in this team',
    errorMessage: null,
    scopeId: '55555555-5555-4555-8555-555555555555',
    scopeType: 'team',
    status: 'connecting',
  }

  let closed = false
  let postCount = 0
  const keyClient = {
    delete: async () => undefined,
    get: async () => [],
    patch: async () => undefined,
    post: async () => {
      postCount += 1
      return { connectionId: teamConnection.id, status: 'needs_secret' }
    },
    put: async () => undefined,
  } as unknown as ApiClient
  const keyQc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => {
      root.render(
        h(
          QueryClientProvider,
          { client: keyQc },
          h(
            ApiClientProvider,
            { client: keyClient },
            h(AppConnectDialog, {
              app: keyApp,
              onClose: () => { closed = true },
              open: true,
              reconnectConnection: teamConnection,
            }),
          ),
        ),
      )
    })
    await settle()

    const addKeyBtn = [...dom.window.document.querySelectorAll('button')]
      .find((btn) => btn.className.includes('admin-button-secondary') && btn.className.includes('admin-button-compact'))
    assert.ok(addKeyBtn, 'expected button to open key entry dialog')
    await act(async () => { addKeyBtn.click() })
    await settle()

    assert.equal(dom.window.document.querySelector('[data-testid="app-key-shared"]'), null)
    assert.equal(closed, false)
    assert.equal(postCount, 1)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    keyQc.clear()
  }

  let oauthClosed = false
  let oauthReconnectCalls = 0
  const oauthClient = {
    delete: async () => undefined,
    get: async () => [],
    patch: async () => undefined,
    post: async () => {
      oauthReconnectCalls += 1
      return {
        authorizationUrl: 'https://example.test/oauth/authorize',
        connectionId: teamConnection.id,
        status: 'authorize',
      }
    },
    put: async () => undefined,
  } as unknown as ApiClient
  const oauthQc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const oauthContainer = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(oauthContainer)
  const oauthRoot = createRoot(oauthContainer)
  const origOpen = dom.window.open
  dom.window.open = (() => ({
    close: () => undefined,
    closed: false,
    focus: () => undefined,
  })) as unknown as typeof dom.window.open
  try {
    let dialogOpen = true
    const renderOAuth = () =>
      h(
        QueryClientProvider,
        { client: oauthQc },
        h(
          ApiClientProvider,
          { client: oauthClient },
          h(AppConnectDialog, {
            app,
            onClose: () => {
              oauthClosed = true
              dialogOpen = false
            },
            open: dialogOpen,
            reconnectConnection: teamConnection,
          }),
        ),
      )
    await act(async () => { oauthRoot.render(renderOAuth()) })
    await settle()
    assert.equal(oauthReconnectCalls, 1)

    const cancelLinkBtn = [...dom.window.document.querySelectorAll('button')]
      .find((btn) => btn.className.includes('underline') && btn.textContent?.includes('Cancel'))
    assert.ok(cancelLinkBtn, 'expected inline Cancel button during awaiting_authorization')
    await act(async () => {
      cancelLinkBtn.click()
      oauthRoot.render(renderOAuth())
    })
    await settle()

    assert.equal(oauthClosed, true)
    assert.equal(oauthReconnectCalls, 1, 'Cancel must close rather than restarting reconnect')
  } finally {
    dom.window.open = origOpen
    await act(async () => oauthRoot.unmount())
    oauthContainer.remove()
    oauthQc.clear()
  }
})
