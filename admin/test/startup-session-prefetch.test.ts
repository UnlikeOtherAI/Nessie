import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearPrefetchedSessionForTests,
  consumePrefetchedSession,
  prefetchStartupSession,
} from '../src/providers/startup-session-prefetch.js'
import { blockAmbientRefresh, unblockAmbientRefresh } from '../src/providers/ambient-refresh-gate.js'

const makeJwt = (expSeconds: number): string =>
  `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify({ exp: expSeconds })).toString('base64url')}.sig`

const withDom = (
  entries: Record<string, string>,
  fetchImpl: typeof globalThis.fetch,
  fn: () => Promise<void> | void,
) => {
  const store = new Map(Object.entries(entries))
  const host = globalThis as Record<string, unknown>
  const prevWindow = Object.getOwnPropertyDescriptor(host, 'window')
  const prevStorage = Object.getOwnPropertyDescriptor(host, 'localStorage')
  const prevFetch = Object.getOwnPropertyDescriptor(host, 'fetch')
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    removeItem: (key: string) => { store.delete(key) },
    setItem: (key: string, value: string) => { store.set(key, value) },
  }
  Object.defineProperty(host, 'localStorage', { configurable: true, value: storage })
  Object.defineProperty(host, 'window', {
    configurable: true,
    value: { location: { href: 'https://app.nessie.works/channels', origin: 'https://app.nessie.works', pathname: '/channels', search: '' }, localStorage: storage },
  })
  Object.defineProperty(host, 'fetch', { configurable: true, value: fetchImpl })
  const cleanup = () => {
    clearPrefetchedSessionForTests()
    unblockAmbientRefresh()
    if (prevWindow) Object.defineProperty(host, 'window', prevWindow)
    else delete host.window
    if (prevStorage) Object.defineProperty(host, 'localStorage', prevStorage)
    else delete host.localStorage
    if (prevFetch) Object.defineProperty(host, 'fetch', prevFetch)
    else delete host.fetch
  }
  return Promise.resolve().then(fn).finally(cleanup)
}

test('prefetches /api/auth/me once for a fresh stored bearer and consumes it on match', async () => {
  const freshToken = makeJwt(Math.floor(Date.now() / 1000) + 3600)
  const calls: string[] = []
  await withDom(
    {
      'nessie.admin.token': freshToken,
      'nessie.admin.token-mode': JSON.stringify({ mode: 'renewable', token: freshToken }),
    },
    (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'nope' } }), {
        status: 401, headers: { 'content-type': 'application/json' },
      })
    }) as typeof globalThis.fetch,
    async () => {
      prefetchStartupSession()
      assert.equal(calls.length, 1)
      assert.ok(calls[0]?.endsWith('/api/auth/me'))
      // Wait past settlement before first consumption (fast LAN / slow locale init case).
      await new Promise((resolve) => setTimeout(resolve, 10))
      const prefetched = consumePrefetchedSession(freshToken)
      assert.ok(prefetched !== null)
      // StrictMode synchronous double-mount reuses the same promise without a second request.
      assert.equal(consumePrefetchedSession(freshToken), prefetched)
      const result = await prefetched
      assert.equal(result.kind, 'unauthenticated')
      // One-shot consumption: a retry always issues a fresh request.
      assert.equal(consumePrefetchedSession(freshToken), null)
    },
  )
})

test('skips prefetch for expired or fenced sessions so single-use refresh cookies stay in the coordinator', async () => {
  const expiredToken = makeJwt(Math.floor(Date.now() / 1000) - 60)
  const calls: string[] = []
  await withDom(
    {
      'nessie.admin.token': expiredToken,
      'nessie.admin.token-mode': JSON.stringify({ mode: 'renewable', token: expiredToken }),
    },
    (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response('{}', { status: 200 })
    }) as typeof globalThis.fetch,
    () => {
      prefetchStartupSession()
      assert.equal(calls.length, 0)
      assert.equal(consumePrefetchedSession(expiredToken), null)
    },
  )

  const freshToken = makeJwt(Math.floor(Date.now() / 1000) + 3600)
  await withDom(
    {
      'nessie.admin.token': freshToken,
      'nessie.admin.token-mode': JSON.stringify({ mode: 'renewable', token: freshToken }),
    },
    (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return new Response('{}', { status: 200 })
    }) as typeof globalThis.fetch,
    () => {
      blockAmbientRefresh()
      prefetchStartupSession()
      assert.equal(calls.length, 0)
    },
  )
})
