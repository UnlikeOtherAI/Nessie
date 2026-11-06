import { favoriteKeys } from '../src/facades/favorites/keys'
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { createApiClient } from '../src/lib/api-client'
import { makeMe, project } from '../e2e/live-entitlements/data'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { TeamQueryProvider } from '../src/providers/TeamQueryProvider'
import { readCacheScope } from '../src/providers/read-cache-policy'
import { READ_CACHE_KEY, READ_CACHE_VERSION } from '../src/lib/read-query-cache'
import { activateTeamContent, retireTeamContent, scopedContentStorageKey } from '../src/lib/team-content-context'
import { projectKeys } from '../src/facades/projects/keys'

test('StrictMode keeps product projections and stable favorite references; real retirement clears them and teardown stops writes', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const favorite = { targetId: project.id, targetType: 'agent', createdAt: project.createdAt }
  const me = makeMe('member')
  let client: QueryClient | undefined
  const Capture = () => { client = useQueryClient(); return null }
  const sessionClient = new QueryClient()
  const api = createApiClient(null)
  const root = createRoot(dom.window.document.getElementById('root')!)
  const draw = () => root.render(h(StrictMode, null,
    h(QueryClientProvider, { client: sessionClient },
      h(AuthSessionContext.Provider, { value: { me } as AuthSessionContextValue },
        h(ApiClientProvider, { client: api }, h(TeamQueryProvider, null, h(Capture)))))))
  try {
    activateTeamContent({ apiOrigin: dom.window.location.origin, userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    const key = scopedContentStorageKey(READ_CACHE_KEY)!
    dom.window.localStorage.setItem(key, JSON.stringify({ version: READ_CACHE_VERSION,
      scope: readCacheScope(dom.window.location.origin, me),
      entries: [{ key: favoriteKeys.all, data: [favorite], updatedAt: Date.now() },
        { key: projectKeys.all, data: [project], updatedAt: Date.now() }],
    }))
    await act(async () => draw())
    assert.deepEqual(client!.getQueryData(favoriteKeys.all), [favorite], 'effect replay keeps stable references')
    assert.deepEqual(client!.getQueryData(projectKeys.all), [project], 'effect replay keeps admitted product projections')
    await act(async () => retireTeamContent())
    assert.equal(client!.getQueryData(projectKeys.all), undefined, 'real retirement clears admitted memory')
    assert.equal(dom.window.localStorage.getItem(key), null, 'real retirement clears its disk snapshot')
    client!.setQueryData(projectKeys.all, [project])
    await new Promise((done) => setTimeout(done, 1_100))
    assert.equal(dom.window.localStorage.getItem(key), null, 'late data cannot re-save a retired scope')
    await act(async () => root.unmount())
    const snapshot = [...Object.keys(dom.window.localStorage)].map((item) => dom.window.localStorage.getItem(item))
    client!.setQueryData(projectKeys.all, [{ ...project, name: 'Late unmounted data' }])
    await new Promise((done) => setTimeout(done, 1_100))
    const afterUnmount = [...Object.keys(dom.window.localStorage)].map((item) => dom.window.localStorage.getItem(item))
    assert.deepEqual(afterUnmount, snapshot)
  } finally {
    await act(async () => root.unmount())
    client?.clear(); sessionClient.clear(); retireTeamContent(); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
