import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createRoot } from 'react-dom/client'

// Browser globals precede TanStack's import so its observer uses real browser
// timer and focus behavior rather than the server-rendering timer exemption.
test('access capability stays quiet until focus, reconnect or authenticated invalidation', async (t) => {
  const dom = new JSDOM('<div id="app"></div>', { url: 'https://nessie.example.test' })
  const names = ['window', 'document', 'React', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const saved = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, React,
    IS_REACT_ACT_ENVIRONMENT: true })
  const { QueryClient, QueryClientProvider, focusManager, onlineManager } = await import('@tanstack/react-query')
  const { ApiClientProvider } = await import('@nessie/client-core')
  const { useAccessCheckCapability } = await import('../src/facades/accounts/hooks.js')
  const { accountKeys } = await import('../src/facades/accounts/keys.js')
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  let reads = 0
  let allowed = true
  const api = { get: async () => { reads += 1; return { allowed } } } as unknown as
    import('@nessie/client-core').ApiClient
  const Probe = () => {
    const result = useAccessCheckCapability()
    return <span>{String(result.data?.allowed)}</span>
  }
  const root = createRoot(dom.window.document.getElementById('app')!)
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 20))
  try {
    t.mock.timers.enable({ apis: ['setInterval'] })
    await React.act(async () => { root.render(<QueryClientProvider client={client}>
      <ApiClientProvider client={api}><Probe /></ApiClientProvider>
    </QueryClientProvider>); await flush() })
    assert.equal(reads, 1)
    await React.act(async () => { t.mock.timers.tick(60_001); await flush() })
    assert.equal(reads, 1, 'an idle screen must not repeatedly check UOA')
    allowed = false
    await React.act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); await flush() })
    assert.equal(reads, 2)
    assert.equal(dom.window.document.getElementById('app')!.textContent, 'false')
    await React.act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); await flush() })
    assert.equal(reads, 3)
    await React.act(async () => { await client.invalidateQueries({ queryKey: accountKeys.all }); await flush() })
    assert.equal(reads, 4)
  } finally {
    await React.act(async () => { root.unmount() })
    client.clear()
    focusManager.setFocused(undefined)
    onlineManager.setOnline(true)
    t.mock.timers.reset()
    dom.window.close()
    for (const name of names) {
      const descriptor = saved.get(name)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
