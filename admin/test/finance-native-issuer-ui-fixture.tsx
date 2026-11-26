import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { useIssuerEditor } from '../src/facades/finance-native-issuer/useIssuerEditor'
import { makeMe } from '../e2e/live-entitlements/data'
import { createIssuerFixture, issuerIds } from '../e2e/finance-native-issuer/data'

export const mountIssuerEditor = async (first = false) => {
  const me = makeMe('member'); me.user.superAdmin = true
  me.context.organizationId = issuerIds.organizationId; me.context.teamId = issuerIds.teamId
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/finance/live/issuer' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, value: 'visible' })
  const intervals = new Set<() => void>()
  dom.window.setInterval = ((callback: () => void) => {
    intervals.add(callback); return intervals.size
  }) as typeof dom.window.setInterval
  dom.window.clearInterval = () => undefined
  const readmit = () => activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id,
    organizationId: issuerIds.organizationId, teamId: issuerIds.teamId })
  readmit()
  const fixture = createIssuerFixture(first)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  let editor: ReturnType<typeof useIssuerEditor>
  const Probe = () => { editor = useIssuerEditor(fixture.gateway); return null }
  await act(async () => root.render(h(QueryClientProvider, { client },
    h(AuthSessionContext.Provider, { value: { me } as AuthSessionContextValue }, h(MemoryRouter, null, h(Probe))))))
  const flush = async () => act(async () => { await new Promise(done => setTimeout(done, 0)) })
  const waitFor = async (condition: () => boolean) => {
    for (let attempt = 0; attempt < 100 && !condition(); attempt++) await flush()
    assert.ok(condition(), 'Expected native issuer editor state did not arrive')
  }
  await waitFor(() => Boolean(editor?.draft.draft.initialized))
  return { ...fixture, dom, get editor() { return editor! }, waitFor, flush, readmit,
    cycle: async () => act(async () => { for (const callback of intervals) callback() }),
    close: async () => {
      fixture.release()
      await act(async () => { root.unmount(); await client.cancelQueries(); client.clear()
        await new Promise<void>(done => setTimeout(done, 0)) })
      retireTeamContent(); dom.window.close()
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    },
  }
}
