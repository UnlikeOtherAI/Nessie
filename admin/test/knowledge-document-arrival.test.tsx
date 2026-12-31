import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { KnowledgeProvider, useKnowledge } from '../src/components/features/knowledge/KnowledgeProvider'
import { useKnowledgePageDeepLink } from '../src/components/features/knowledge/useKnowledgePageDeepLink'
import { useKnowledgeRootDirectory } from '../src/components/features/knowledge/useKnowledgeRootDirectory'
import { agentKeys } from '../src/facades/agents/keys'
import { knowledgeKeys } from '../src/facades/knowledge/keys'
import { useTrackLocationKey } from '../src/navigation/redirect'
import { beginStackTransition } from '../src/navigation/transition-state'
import { page, pageId, space, spaceId } from './knowledge-page-deep-link-fixture'

const Probe = () => {
  useTrackLocationKey()
  const location = useLocation()
  const knowledge = useKnowledge()
  useKnowledgePageDeepLink()
  useKnowledgeRootDirectory({ ...knowledge, pathname: location.pathname, routeCovered: false })
  return h('div', null, h('output', { id: 'reader' }, knowledge.openPageId ?? 'none'),
    h('output', { id: 'uri' }, location.pathname),
    h('output', { id: 'unavailable' }, String(knowledge.spaceUnavailable)))
}

for (const scenario of ['existing', 'new-in-cached-home', 'refused-refresh', 'temporary-failure'] as const) {
  test(`document arrival waits for intent stripping and restores ${scenario}`, async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/knowledge-base' })
    const globals = { document: dom.window.document, window: dom.window, navigator: dom.window.navigator,
      Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, CustomEvent: dom.window.CustomEvent,
      IS_REACT_ACT_ENVIRONMENT: true, React }
    const before = new Map<string, PropertyDescriptor | undefined>()
    for (const [key, value] of Object.entries(globals)) {
      before.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    let reads = 0
    const get: ApiClient['get'] = async <T,>(path: string): Promise<T> => {
      if (path.startsWith('/api/v1/knowledge/spaces?')) return [space] as T
      if (path === `/api/v1/knowledge/spaces/${spaceId}`) return space as T
      if (path === `/api/v1/knowledge/spaces/${spaceId}/page-summaries`) {
        reads += 1
        if (scenario === 'refused-refresh') throw new ApiClientError('Access refused', 'FORBIDDEN', 403)
        if (scenario === 'temporary-failure') throw new ApiClientError('Try again', 'UNAVAILABLE', 503)
        return [page] as T
      }
      if (path === `/api/v1/knowledge/pages/${pageId}`) return page as T
      throw new Error(`Unexpected GET ${path}`)
    }
    const unavailable = async () => { throw new Error('Unexpected write') }
    const api = { get, getPage: async <T,>(path: string) => ({ data: await get<T>(path),
      meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 1 } }),
      post: async <T,>(path: string): Promise<T> => {
        assert.equal(path, '/api/v1/knowledge/my-docs')
        return { spaceId } as T
      }, patch: unavailable, put: unavailable, delete: unavailable } as ApiClient
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } })
    const agentHome = { space: { id: spaceId, canRead: true, name: space.name } }
    const agentKey = agentKeys.documents('delegated')
    client.setQueryData(agentKey, agentHome)
    if (scenario !== 'existing') client.setQueryData(knowledgeKeys.pageSummaries(spaceId), [])
    const container = dom.window.document.createElement('div')
    dom.window.document.body.append(container)
    const root = createRoot(container)
    const endTransition = beginStackTransition()
    const settle = async () => {
      for (let count = 0; count < 20; count += 1) {
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
      }
    }
    try {
      await act(async () => {
        root.render(h(QueryClientProvider, { client }, h(ApiClientProvider, { client: api },
          h(MemoryRouter, { initialEntries: [`/knowledge-base?spaceId=${spaceId}&pageId=${pageId}`] },
            h(KnowledgeProvider, null, h(Probe))))))
      })
      await settle()
      assert.equal(container.querySelector('#uri')?.textContent, '/knowledge-base')
      assert.equal(container.querySelector('#reader')?.textContent, 'none', 'no competing canonical redirect mid-slide')
      await act(async () => { endTransition() })
      await settle()
      assert.equal(container.querySelector('#uri')?.textContent, `/knowledge-base/spaces/${spaceId}/items/${pageId}`)
      const refused = scenario === 'refused-refresh'
      assert.equal(container.querySelector('#reader')?.textContent,
        refused || scenario === 'temporary-failure' ? 'none' : pageId)
      assert.equal(container.querySelector('#unavailable')?.textContent, String(refused))
      assert.deepEqual(client.getQueryData(agentKey), refused ? { space: { canRead: false } } : agentHome)
      assert.equal(reads, 1, 'the entitled directory is read once, including a still-fresh cache missing the item')
      await settle()
      assert.equal(reads, 1, 'refusal must not cause an unbounded refresh loop')
    } finally {
      endTransition()
      await act(async () => { root.unmount() })
      client.clear()
      dom.window.close()
      for (const [key, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    }
  })
}
