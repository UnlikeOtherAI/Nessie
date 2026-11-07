import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { KnowledgeSpaceResponse } from '@nessie/schemas'
import { useSavedKnowledgeRead } from '../src/facades/knowledge/useSavedKnowledgeRead'
import { knowledgeKeys } from '../src/facades/knowledge/keys'
import { SavedKnowledgeSpaceSchema, restoreKnowledgeSpace } from '../src/facades/knowledge/navigation-cache'
import { createReadQueryCache, READ_CACHE_KEY } from '../src/lib/read-query-cache'
import { projectCachedRead, deniedReadFamilies } from '../src/providers/read-cache-policy'

test('saved document navigation survives StrictMode and transient refreshes; writes wait for live facts and refusals clear it', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const globals = { window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true }
  const before = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  const id = '84000000-0000-4000-8000-000000000001'
  const space: KnowledgeSpaceResponse = { id, name: 'Saved documents', organizationId: id, projectId: id,
    ownerAgentId: null, visibility: 'private', createdAt: '2026-11-07T10:00:00Z', updatedAt: '2026-11-07T10:00:00Z',
    description: null, metadata: null, writeRestricted: false, memberUserIds: [], memberAgentIds: [],
    canWrite: true, canManageAccess: true, sensitivityTier: 'normal', createdBy: id, deletedAt: null,
    sourceRef: 'kb://test', visibilityReason: 'Allowed', policyChainTrace: [] }
  const client = new QueryClient({ defaultOptions: {
    queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity },
  } })
  const cache = createReadQueryCache({ queryClient: client, storage: () => dom.window.localStorage,
    project: projectCachedRead, deniedFamilies: deniedReadFamilies })
  cache.activate('person-team'); cache.start()
  client.setQueryData(knowledgeKeys.spaceNavigation(id), projectCachedRead(knowledgeKeys.spaceNavigation(id), space))
  let release!: (space: KnowledgeSpaceResponse) => void
  const pending = new Promise<KnowledgeSpaceResponse>(resolve => { release = resolve })
  const Host = () => {
    const source = useQuery({ queryKey: knowledgeKeys.space(id), queryFn: () => pending })
    const shown = useSavedKnowledgeRead(source, knowledgeKeys.space(id), knowledgeKeys.spaceNavigation(id),
      SavedKnowledgeSpaceSchema, restoreKnowledgeSpace)
    return h('pre', null, JSON.stringify({ title: shown.data?.name, canWrite: shown.data?.canWrite,
      saved: shown.isSaved, loading: shown.isLoading, failed: shown.isError }))
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const state = () => JSON.parse(dom.window.document.querySelector('pre')!.textContent!)
  const waitForRender = async (ready: () => boolean) => {
    for (let attempt = 0; attempt < 50 && !ready(); attempt++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    }
    assert(ready(), 'the query observer notification reaches the rendered surface')
  }
  try {
    await act(async () => root.render(h(StrictMode, null, h(QueryClientProvider, { client }, h(Host)))))
    assert.deepEqual(state(), { title: space.name, canWrite: false, saved: true, loading: false, failed: false })
    assert.equal(client.getQueryData(knowledgeKeys.space(id)), undefined)
    await act(async () => { release(space); await pending })
    await waitForRender(() => state().canWrite === true)
    assert.deepEqual(state(), { title: space.name, canWrite: true, saved: false, loading: false, failed: false })
    await act(async () => {
      await client.fetchQuery({ queryKey: knowledgeKeys.space(id), staleTime: 0,
        queryFn: async () => { throw Object.assign(new Error('Temporary outage'), { status: 503 }) } }).catch(() => undefined)
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    assert.equal(state().title, space.name)
    assert.equal(state().failed, false)
    await act(async () => {
      await client.fetchQuery({ queryKey: knowledgeKeys.space(id), staleTime: 0,
        queryFn: async () => { throw Object.assign(new Error('Refused'), { status: 403 }) } }).catch(() => undefined)
    })
    await waitForRender(() => state().failed === true)
    assert.equal(state().title, undefined)
    assert.equal(state().canWrite, undefined)
    assert.equal(state().failed, true)
    cache.flush()
    assert(!dom.window.localStorage.getItem(READ_CACHE_KEY)?.includes(space.name))
  } finally {
    await act(async () => root.unmount())
    cache.stop(); client.clear(); dom.window.close()
    for (const [key, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
