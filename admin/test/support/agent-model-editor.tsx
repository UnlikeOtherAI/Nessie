import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import type { AgentModelOption } from '../../src/lib/api-client'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { installTestGlobals } from './install-test-globals'

export const mountAgentModelEditor = (t: TestContext, models: AgentModelOption[]) => {
  const dom = new JSDOM('<!doctype html><body><main></main></body>', {
    pretendToBeVisual: true, url: 'http://localhost/',
  })
  const { window } = dom
  window.HTMLElement.prototype.scrollIntoView = () => undefined
  const restore = installTestGlobals({
    window, document: window.document, navigator: window.navigator, localStorage: window.localStorage,
    Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  })
  activateTeamContent({ apiOrigin: 'http://localhost', userId: 'user', organizationId: 'org', teamId: 'team' })
  const root = createRoot(window.document.querySelector('main')!)
  const query = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  t.after(async () => {
    await act(async () => root.unmount())
    query.clear()
    retireTeamContent()
    restore()
    window.close()
  })
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  const sent: { path: string; body: Record<string, unknown> }[] = []
  let refusals = 0
  let hold: Promise<void> | undefined
  const write = (answer: unknown) => async (path: string, body: Record<string, unknown>) => {
    sent.push({ path, body })
    const gate = hold
    hold = undefined
    if (gate) await gate
    if (refusals > 0) {
      refusals -= 1
      throw new Error('The computer did not answer.')
    }
    return answer
  }
  const api = { post: write({ bindingId: 'binding' }), put: write({}), get: async (path: string) => {
    if (path.startsWith('/api/v1/agents/models')) return models
    if (path.startsWith('/api/v1/inference/tiers')) return { tiers: [], residency: null }
    if (path.startsWith('/api/v1/inference/local/hosts')) return { hosts: [] }
    return []
  } } as unknown as ApiClient
  const auth = { me: null, token: null } as never
  return {
    render: async (children: ReactNode) => {
      await act(async () => root.render(
        <QueryClientProvider client={query}>
          <ApiClientProvider client={api}>
            <AuthSessionContext.Provider value={auth}>
              <MemoryRouter>{children}</MemoryRouter>
            </AuthSessionContext.Provider>
          </ApiClientProvider>
        </QueryClientProvider>,
      ))
      await settle()
    },
    click: async (find: () => HTMLElement | null | undefined) => {
      const target = find()
      assert.ok(target, 'the control is there')
      await act(async () => target.click())
      await settle()
    },
    document: window.document,
    holdNext: () => {
      let release!: () => void
      hold = new Promise<void>(resolve => { release = resolve })
      return release
    },
    refuseNext: () => { refusals = 1 },
    sent,
  }
}
