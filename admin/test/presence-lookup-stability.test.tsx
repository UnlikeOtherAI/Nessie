import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { presenceKeys } from '../src/facades/presence/keys'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { PresenceProvider, usePresenceLookup } from '../src/providers/PresenceProvider'

test('the presence lookup survives unrelated renders and changes with the live presence/status map', async () => {
  const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'http://localhost' })
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
  } })
  const initial = { users: [{ userId: 'other', state: 'online', manualState: null, statusEmoji: null,
    statusLabel: null, since: null }] }
  client.setQueryData(presenceKeys.all, initial)
  const api = { post: async () => ({}), get: async () => initial } as unknown as ApiClient
  const session = { token: 'synthetic', me: { user: { id: 'self' } } } as unknown as AuthSessionContextValue
  const seen: ReturnType<typeof usePresenceLookup>[] = []
  const Probe = ({ revision }: { revision: number }) => {
    const lookup = usePresenceLookup()
    seen.push(lookup)
    const presence = lookup('other')
    assert.equal(lookup(null), null)
    return h('div', null, revision, '|', presence?.state, '|', presence?.statusEmoji)
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = (revision: number) => act(async () => root.render(
    h(QueryClientProvider, { client }, h(ApiClientProvider, { client: api },
      h(AuthSessionContext.Provider, { value: session }, h(PresenceProvider, null, h(Probe, { revision }))))),
  ))
  try {
    await render(0)
    const first = seen.at(-1)
    assert.ok(first)
    for (let revision = 1; revision <= 100; revision += 1) {
      await render(revision)
      assert.equal(seen.at(-1), first)
    }
    await act(async () => {
      client.setQueryData(presenceKeys.all, { users: [{ ...initial.users[0], state: 'away', statusEmoji: '☕' }] })
      await new Promise((done) => setTimeout(done, 0))
    })
    assert.notEqual(seen.at(-1), first)
    assert.match(dom.window.document.body.textContent ?? '', /away\|☕/)
    assert.equal(seen.at(-1)?.('other')?.statusEmoji, '☕')
  } finally {
    await act(async () => { root.unmount() })
    client.clear()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
