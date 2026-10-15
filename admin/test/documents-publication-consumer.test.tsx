import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { useKnowledgeMutations } from '../src/components/features/knowledge/useKnowledgeMutations'
import { usePublishedBodyDisclosure } from '../src/facades/knowledge/body-disclosure-hooks'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

test('the owning publication callback and sharing hook retain exact version and source review proofs', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://nessie.example.test' })
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const pageId = '74000000-0000-4000-8000-000000000001'
  const versionId = '74000000-0000-4000-8000-000000000002'
  const projectId = '74000000-0000-4000-8000-000000000003'
  const review = { pageId, versionId, projectId, versionNumber: 2, projectName: 'Research',
    body: 'Published words only', contentHash: 'a'.repeat(64), basisHash: 'b'.repeat(64), grantId: null }
  const writes: Array<{ path: string; body: unknown }> = []
  const api = { get: async () => structuredClone(review), post: async (path: string, body: unknown) => {
    writes.push({ path, body })
    return { id: pageId }
  } } as unknown as ApiClient
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
  } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const noop = () => {}
  const Consumer = () => {
    const mutations = useKnowledgeMutations({ pagesById: new Map(), navigation: {
      selectedSpaceId: projectId, closeOverlays: noop, openPagePath: noop, browseTo: noop,
      readEditor: () => null, readPagePath: () => [], selectSpace: noop,
      setEditor: noop, setSpaceSettingsOpen: noop,
    } as never })
    const disclosure = usePublishedBodyDisclosure(pageId, true)
    return h('div', null,
      h('button', { onClick: () => mutations.publishPage(pageId, versionId) }, 'Publish reviewed version'),
      h('button', { disabled: !disclosure.review.data,
        onClick: () => disclosure.share.mutate(disclosure.review.data!) }, 'Share reviewed body'))
  }
  const flush = () => new Promise<void>((done) => setTimeout(done, 20))
  const click = (text: string) => {
    const button = [...dom.window.document.querySelectorAll('button')].find((entry) => entry.textContent === text)
    assert.ok(button); assert.equal(button.disabled, false); button.click()
  }
  try {
    activateTeamContent({ apiOrigin: 'https://nessie.example.test', userId: 'actor', organizationId: 'org', teamId: 'team' })
    await act(async () => { root.render(h(QueryClientProvider, { client },
      h(ApiClientProvider, { client: api }, h(Consumer)))); await flush() })
    await act(async () => { await flush() })
    assert.deepEqual(writes, [], 'Reading the publication review never grants body access')
    await act(async () => { click('Publish reviewed version'); await flush() })
    await act(async () => { click('Share reviewed body'); await flush() })
    assert.deepEqual(writes, [
      { path: `/api/knowledge-base/pages/${pageId}/publish`, body: { expectedVersionId: versionId } },
      { path: `/api/knowledge-base/pages/${pageId}/project-body-disclosure`, body: {
        versionId, projectId, contentHash: review.contentHash, basisHash: review.basisHash } },
    ])
    assert.equal(review.body, 'Published words only')
  } finally {
    await act(async () => root.unmount())
    client.clear(); retireTeamContent(); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
