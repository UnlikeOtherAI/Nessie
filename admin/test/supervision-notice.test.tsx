import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { MeResponse } from '@nessie/schemas'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context'
import { initializeTestLocalization } from './support/localization-assertions'

/**
 * The notice a room the supervisors' read reaches shows to everyone in it
 * (docs/standards/member-supervision.md): the work words in a work team, and
 * in a family the parents named by the family's own names for them, in
 * English and Czech, or "Parents" when there is nobody to name.
 */

const meFor = (teamInterface: 'work' | 'family'): MeResponse => ({
  user: { id: 'child-1', roleIds: ['member'], preferences: {} },
  auth: { providerId: 'local', providerType: 'local-bootstrap' },
  context: { organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1', teamInterface, supervised: true },
} as unknown as MeResponse)

test('the notice names who can read the conversation, in the interface’s words', async () => {
  await initializeTestLocalization()
  const { default: i18n } = await import('../src/i18n/i18n')
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5455/', pretendToBeVisual: true })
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
  const { SupervisionNotice } = await import('../src/components/features/supervision/SupervisionNotice')

  let readable = true
  let parents: Array<{ id: string; displayName: string; email: string; role: string }> = []
  const api = {
    get: async (path: string) => path.endsWith('/supervision')
      ? { readableBySupervisors: readable }
      : path === '/api/users' ? parents : {},
  } as unknown as Parameters<typeof ApiClientProvider>[0]['client']
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  let shown = 0
  const show = async (teamInterface: 'work' | 'family', language: string): Promise<string> => {
    // The family shell has loaded its own words before any family screen renders.
    await act(async () => { await i18n.changeLanguage(language); await i18n.loadNamespaces(['family-shell', 'settings']) })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    shown += 1
    // A key per case: each case mounts afresh on its own query client.
    await act(async () => root.render(h(QueryClientProvider, { client: queryClient, key: shown },
      h(AuthSessionContext.Provider, { value: { me: meFor(teamInterface), sessionState: 'authenticated',
        startupSettled: true, applyMeResponse: async () => undefined } as unknown as AuthSessionContextValue },
      h(ApiClientProvider, { client: api }, h(SupervisionNotice, { channelId: 'channel-1' }))))))
    for (let turn = 0; turn < 200; turn += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
      const text = container.querySelector('[data-testid="supervision-notice"]')?.textContent ?? ''
      if (!readable && turn > 20) break
      if (text && (teamInterface === 'work' || parents.length === 0 || text.includes(parents[0]!.displayName))) break
    }
    queryClient.clear()
    return container.querySelector('[data-testid="supervision-notice"]')?.textContent?.trim() ?? ''
  }
  try {
    assert.equal(await show('work', 'en-GB'), 'Admins of this team can read this conversation.')
    assert.equal(await show('work', 'de'), 'Die Admins dieses Teams können diese Unterhaltung lesen.')
    assert.equal(await show('family', 'en-GB'), 'Parents can read this chat')
    parents = [
      { id: 'mum', displayName: 'Mum', email: 'mum@example.test', role: 'owner' },
      { id: 'dad', displayName: 'Dad', email: 'dad@example.test', role: 'admin' },
      { id: 'gran', displayName: 'Gran', email: 'gran@example.test', role: 'member' },
    ]
    assert.equal(await show('family', 'en-GB'), 'Mum and Dad can read this chat')
    // Czech joins the names with "a" and a non-breaking space, as its list format does.
    const czechNames = new Intl.ListFormat('cs', { style: 'long', type: 'conjunction' }).format(['Mum', 'Dad'])
    assert.equal(await show('family', 'cs'), `Tento chat mohou číst ${czechNames}`)
    parents = [{ id: 'mum', displayName: 'Máma', email: 'mum@example.test', role: 'owner' }]
    assert.equal(await show('family', 'cs'), 'Tento chat může číst Máma')
    readable = false
    assert.equal(await show('family', 'en-GB'), '')
  } finally {
    await act(async () => root.unmount())
    container.remove()
    await i18n.changeLanguage('en-GB')
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
  }
})
