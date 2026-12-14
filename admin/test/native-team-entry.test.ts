import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import { AuthSessionApiError } from '@nessie/client-core'
import type { MeResponse } from '@nessie/schemas'
import { initializeTestLocalization } from './support/localization-assertions.js'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { retireAppQueryClient } from './support/app-query-client.js'

const workMe = {
  auth: { providerId: 'uoa', providerType: 'uoa' },
  context: { organizationId: 'local-org', projectId: 'local-project', teamId: 'local-family-team' },
  session: { sessionId: 'session-1' },
  uoaTeams: [{
    active: false,
    interface: 'work',
    organizationId: 'ext-org-work',
    orgName: 'Acme',
    teamId: 'ext-team-work',
    label: 'Product',
  }],
  user: { id: 'user-1', preferences: { theme: 'daylight' } },
} as unknown as MeResponse

const settle = async (act: (callback: () => Promise<void>) => Promise<void>): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

test('NativeTeamEntry launches re-authorization on SSO_TEAM_REAUTH_REQUIRED and recovers if cancelled', async () => {
  await initializeTestLocalization()
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.nessie.works/channels',
  })
  const restoreDom = installLoginRecoveryDom(dom)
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
  const { ApiClientProvider } = await import('../src/providers/ApiClientProvider.js')
  const { EntryStageProvider } = await import('../src/providers/EntryStageProvider.js')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider.js')
  const { NativeTeamEntry } = await import('../src/layouts/admin-shell/NativeTeamEntry.js')
  const { NATIVE_EXTERNAL_AUTH_EVENT } = await import('../src/lib/native-external-auth.js')
  const { clearPendingExternalAuth } = await import('../src/lib/pkce.js')
  clearPendingExternalAuth()

  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, dom.window.location.origin)
    if (url.pathname === '/api/hosts/resolve') return Response.json({ data: { kind: null } })
    if (url.pathname === '/api/v1/identity/themes') return Response.json({ data: { themes: [], organizationDefault: null,
      teamDefault: null, effectiveDefault: 'nessie', canManageOrganization: false, canManageTeam: false } })
    if (url.pathname === '/api/v1/identity/organizations/current') return Response.json({ data: null })
    if (url.pathname === '/api/auth/providers/uoa/authorize') {
      return Response.json({ data: { authorizeUrl: 'https://idp.example.test/authorize' } })
    }
    return new Response('unexpected request', { status: 500 })
  }

  const queryClient = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity }, queries: { gcTime: Infinity, retry: false } },
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const session = {
    logout: async () => 'signed-out',
    me: workMe,
    readCurrentAccountSlot: () => 'slot-1',
    readCurrentSessionScope: () => 'scope-1',
    readCurrentToken: () => 'bearer-1',
    readCurrentUserId: () => 'user-1',
    refreshAccessToken: async () => 'bearer-1',
    sessionMode: 'renewable',
    sessionState: 'authenticated',
    startupSettled: true,
    switchContext: async () => { throw new Error('unexpected local switch') },
    switchUoaTeam: async () => {
      throw new AuthSessionApiError('Reauth required', 'SSO_TEAM_REAUTH_REQUIRED', 409)
    },
    token: 'bearer-1',
  } as unknown as AuthSessionContextValue

  try {
    await act(async () => {
      root.render(
        h(
          QueryClientProvider,
          { client: queryClient },
          h(
            AuthSessionContext.Provider,
            { value: session },
            h(
              EntryStageProvider,
              null,
              h(
                ApiClientProvider,
                null,
                h(
                  ThemeProvider,
                  null,
                  h(MemoryRouter, { initialEntries: ['/channels'] }, h(NativeTeamEntry, { me: workMe, teamInterface: 'work' })),
                ),
              ),
            ),
          ),
        ),
      )
    })
    const launches = () => posted.filter((message) => /"type":"nessie:external-auth"/.test(message))
    // PKCE uses Web Crypto. Its completion is independent of a React render tick.
    for (let turn = 0; turn < 100 && !launches().length && !container.querySelector('[role="alert"]'); turn += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
    }
    assert.equal(launches().length, 1, 'reauth error must launch external sign-in rather than showing refusal')
    assert.equal(container.querySelector('[role="alert"]'), null)

    await act(async () => {
      dom.window.dispatchEvent(new dom.window.CustomEvent(NATIVE_EXTERNAL_AUTH_EVENT, {
        detail: { type: 'cancelled' },
      }))
    })
    await settle(act)

    assert.ok(container.querySelector('[role="alert"]'), 'cancelled re-auth settles onto the recovery card')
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
