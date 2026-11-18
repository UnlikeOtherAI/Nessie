import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { JSDOM } from 'jsdom'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { MeResponse } from '@nessie/schemas'

import { ScreenHeader } from '../src/components/shared/ScreenHeader'
import { siteAgentKeys } from '../src/facades/site-agents/keys'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { LocalBackProvider } from '../src/navigation/LocalBackContext'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { SiteAgentHostProvider } from '../src/providers/SiteAgentHostProvider'
import { ToastProvider } from '../src/providers/ToastProvider'

// The supervision readers are outside the page assistant's reach
// (test/site-agent-pilot.test.ts names them with the reason): the real host
// offers its doorway on an allowed page and none on these, with the pilot on.
const identity = { apiOrigin: 'https://nessie.example', userId: '79000000-0000-4000-8000-000000000004',
  organizationId: '79000000-0000-4000-8000-000000000001', teamId: '79000000-0000-4000-8000-000000000003' }
// The pilot answer is in the cache before the first render, so nothing waits on a timer:
// this process runs other files' tests between awaits.
const api = { get: async (path: string) => { throw new Error(`Unexpected read: ${path}`) } } as unknown as ApiClient
const session = { readCurrentAccountSlot: () => null,
  me: { auth: { providerId: 'uoa', providerType: 'local-bootstrap' },
    context: { organizationId: identity.organizationId, teamId: identity.teamId },
    user: { id: identity.userId, roleIds: ['owner'] } } as MeResponse } as AuthSessionContextValue

const doorways = async (pathname: string): Promise<number> => {
  const dom = new JSDOM('<div id="root"></div>', { url: `https://nessie.example${pathname}`, pretendToBeVisual: true })
  const globals = globalThis as unknown as Record<string, unknown>
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'IS_REACT_ACT_ENVIRONMENT',
    'localStorage', 'matchMedia']
  const previous = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  // A wide desktop with a fine pointer: only width queries match.
  const matchMedia = (media: string) => ({ matches: media.includes('min-width'), media, addEventListener: () => undefined,
    removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined })
  Object.defineProperty(dom.window, 'matchMedia', { configurable: true, value: matchMedia })
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element,
    Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true, localStorage: dom.window.localStorage, matchMedia })) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  // React DOM reads the window when first loaded, so it is loaded after the DOM exists.
  const { createRoot } = await import('react-dom/client')
  activateTeamContent(identity)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  queryClient.setQueryData(siteAgentKeys.pilot(), { enabled: true, canTeach: false })
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await act(async () => root.render(<QueryClientProvider client={queryClient}>
      <AuthSessionContext.Provider value={session}><ApiClientProvider client={api}>
        <LocalBackProvider><ToastProvider><MemoryRouter initialEntries={[pathname]}>
          <SiteAgentHostProvider><ScreenHeader title="Fixture page" /></SiteAgentHostProvider>
        </MemoryRouter></ToastProvider></LocalBackProvider>
      </ApiClientProvider></AuthSessionContext.Provider>
    </QueryClientProvider>))
    assert.ok(dom.window.document.body.textContent?.includes('Fixture page'), 'the page rendered')
    return [...dom.window.document.querySelectorAll('button')].filter((button) =>
      (button.getAttribute('aria-label') ?? button.textContent ?? '').trim() === 'Assistant').length
  } finally {
    await act(async () => root.unmount())
    retireTeamContent()
    queryClient.clear()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globals[key]
    }
    dom.window.close()
  }
}

test('the page assistant is offered on an allowed page and cannot be opened on the supervision readers', async () => {
  assert.ok(await doorways('/projects') > 0, 'an allowed page offers the assistant')
  for (const pathname of ['/admin/advanced/safeguarding', '/admin/advanced/safeguarding/case-1',
    '/admin/people/user-1/conversations']) {
    assert.equal(await doorways(pathname), 0, pathname)
  }
})
