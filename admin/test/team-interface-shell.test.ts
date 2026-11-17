import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { MeResponse } from '@nessie/schemas'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context'
import { initializeTestLocalization } from './support/localization-assertions'
import { retireAppQueryClient } from './support/app-query-client'

/**
 * The real appearance boundary sets `data-shell` beside `data-theme` before it
 * mounts any content, so the first frame a person sees is already in the
 * selected team's shell. An explicit built-in theme lets the boundary resolve
 * without the theme catalogue or the organisation.
 */

const meFor = (teamInterface: string | undefined, teamId: string): MeResponse => ({
  user: { id: 'user-1', preferences: { theme: 'nessie' } },
  auth: { providerId: 'local', providerType: 'local-bootstrap' },
  context: { organizationId: 'org-1', projectId: 'project-1', teamId,
    ...(teamInterface ? { teamInterface } : {}) },
} as unknown as MeResponse)

test('the shell attribute is in place before the first content render, and follows the team', async () => {
  await initializeTestLocalization()
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost:5455/', pretendToBeVisual: true,
  })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const values = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element,
    IS_REACT_ACT_ENVIRONMENT: true }
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const { act, createElement: h } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider } = await import('@nessie/client-core')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider')
  const { useTeamInterface } = await import('../src/facades/team/interface')
  const previousFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({ data: { kind: null } })
  const api = { get: async () => ({}), patch: async () => ({}) } as unknown as
    Parameters<typeof ApiClientProvider>[0]['client']
  const seen: Array<{ attribute: string | undefined; hook: string }> = []
  const Probe = () => {
    seen.push({ attribute: dom.window.document.documentElement.dataset.shell, hook: useTeamInterface() })
    return null
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const render = (me: MeResponse) => root.render(h(QueryClientProvider, { client: queryClient },
    h(AuthSessionContext.Provider, { value: { me, sessionState: 'authenticated', startupSettled: true,
      applyMeResponse: async () => undefined } as unknown as AuthSessionContextValue },
    h(ApiClientProvider, { client: api }, h(ThemeProvider, null, h(Probe))))))
  const settle = async (count: number) => {
    for (let turn = 0; turn < 400 && seen.length < count; turn += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
    }
  }
  try {
    await act(async () => render(meFor('family', 'family-team')))
    await settle(1)
    assert.deepEqual(seen[0], { attribute: 'family', hook: 'family' })
    assert.equal(dom.window.document.documentElement.dataset.theme, 'nessie')

    // Switching to a team on a server that predates the field: work, again
    // before that team's content renders.
    seen.length = 0
    await act(async () => render(meFor(undefined, 'work-team')))
    await settle(1)
    assert.deepEqual(seen[0], { attribute: 'work', hook: 'work' })
  } finally {
    await act(async () => root.unmount())
    queryClient.clear()
    container.remove()
    await retireAppQueryClient()
    globalThis.fetch = previousFetch
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
