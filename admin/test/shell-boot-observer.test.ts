import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery, type QueryKey } from '@tanstack/react-query'
import { seedShellBootRefusal, useShellBootRefusalSubscription } from '../src/facades/auth/shell-boot'
import { themeSettingsKeys } from '../src/facades/organization/keys'

test('a boot refusal survives key/enable transitions without fetching and still recovers on invalidation', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://fixture.nessie.works/design/admin/agents' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  try {
    for (const changeKey of [true, false]) {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
      const root = createRoot(dom.window.document.getElementById('root')!)
      const key = themeSettingsKeys.scope('person', 'org', 'team')
      let reads = 0
      let status = ''
      const Probe = ({ queryKey, enabled }: { queryKey: QueryKey; enabled: boolean }) => {
        const subscribed = useShellBootRefusalSubscription(client, queryKey, enabled)
        const query = useQuery({ queryKey, enabled,
          subscribed: process.env.NESSIE_BOOT_REFUSAL_NEGATIVE_CONTROL === '1' ? true : subscribed,
          retryOnMount: false,
          queryFn: async () => { reads += 1; return 'recovered' } })
        status = query.status
        return h('output', null, status)
      }
      const draw = (queryKey: QueryKey, enabled: boolean) => root.render(h(QueryClientProvider, { client },
        h(Probe, { queryKey, enabled })))
      try {
        await act(async () => draw(changeKey ? themeSettingsKeys.scope() : key, false))
        await act(async () => {
          seedShellBootRefusal(client, key, { status: 503, code: 'THEME_ACCESS_UNAVAILABLE', message: 'Unavailable' })
        })
        await act(async () => draw(key, true))
        assert.equal(reads, 0, changeKey ? 'changed key' : 'enabled existing key')
        assert.equal(status, 'error')
        await act(async () => {
          await client.invalidateQueries({ queryKey: key, exact: true })
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
        assert.equal(reads, 1)
        assert.equal(status, 'success')
      } finally { await act(async () => root.unmount()); client.clear() }
    }
  } finally {
    dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
