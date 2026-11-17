import { favoriteKeys } from '../src/facades/favorites/keys'
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { ApiClientProvider, ApiClientError, createApiClient as createCoreApiClient } from '@nessie/client-core'
import { createApiClient } from '../src/lib/api-client'
import { makeMe, project } from '../e2e/live-entitlements/data'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { TeamQueryProvider } from '../src/providers/TeamQueryProvider'
import { readCacheScope } from '../src/providers/read-cache-policy'
import { READ_CACHE_KEY, READ_CACHE_VERSION } from '../src/lib/read-query-cache'
import { activateTeamContent, retireTeamContent, scopedContentStorageKey } from '../src/lib/team-content-context'
import { projectKeys } from '../src/facades/projects/keys'
import { useDisplayUsers } from '../src/facades/users/display'
import { useUserNavigation } from '../src/facades/users/menu-navigation'
import { userKeys } from '../src/facades/users/keys'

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

test('malformed display people remain a query error; the shell keeps rendering and a valid refresh recovers', async (t) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const me = makeMe('member')
  const person = { id: me.user.id, email: me.user.email, displayName: 'First name', role: 'member',
    channelIds: [], createdAt: me.session.issuedAt, updatedAt: me.session.issuedAt }
  let response: unknown = {}
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    assert.equal(String(input), 'https://api.example/api/users/display')
    calls += 1
    return Response.json({ data: response })
  })
  const api = createCoreApiClient({ baseUrl: 'https://api.example', token: null })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const Harness = () => {
    const people = useDisplayUsers()
    const navigation = useUserNavigation(people)
    return h('main', null, 'Shell ready ', navigation?.map(user => user.displayName).join(', ') ?? '')
  }
  const settle = async () => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      await act(async () => { await new Promise(done => setTimeout(done, 10)) })
      const state = client.getQueryState(userKeys.display)
      if (state?.fetchStatus === 'idle' && state.status !== 'pending') return
    }
    assert.fail('Display people query did not settle')
  }
  try {
    await act(async () => root.render(h(QueryClientProvider, { client },
      h(ApiClientProvider, { client: api }, h(Harness)))))
    await settle()
    const failure = client.getQueryState(userKeys.display)?.error
    assert.ok(failure instanceof ApiClientError)
    assert.equal(failure.code, 'INVALID_RESPONSE')
    assert.equal(client.getQueryData(userKeys.display), undefined)
    assert.equal(client.getQueryData(userKeys.navigation), undefined)
    assert.equal(dom.window.document.querySelector('main')?.textContent, 'Shell ready ')
    response = [person]
    await act(async () => { await client.invalidateQueries({ queryKey: userKeys.display, exact: true }) })
    await settle()
    assert.equal(dom.window.document.querySelector('main')?.textContent, 'Shell ready First name')
    const saved = client.getQueryData(userKeys.navigation)
    response = {}
    await act(async () => { await client.invalidateQueries({ queryKey: userKeys.display, exact: true }) })
    await settle()
    assert.equal(client.getQueryState(userKeys.display)?.status, 'error')
    assert.deepEqual(client.getQueryData(userKeys.navigation), saved, 'a malformed refresh cannot replace valid names')
    assert.equal(dom.window.document.querySelector('main')?.textContent, 'Shell ready First name')
    response = [{ ...person, displayName: 'Recovered name' }]
    await act(async () => { await client.invalidateQueries({ queryKey: userKeys.display, exact: true }) })
    await settle()
    assert.equal(dom.window.document.querySelector('main')?.textContent, 'Shell ready Recovered name')
    assert.equal(calls, 4)
  } finally {
    await act(async () => {
      root.unmount(); client.clear()
      // Drain React Query's batched notifications before removing the browser globals.
      await new Promise(done => setTimeout(done, 20))
    })
    dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
