import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { PendingCoreFile } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AgentCoreDrafts } from '../src/components/features/agents/page/AgentCoreDrafts'
import { installTestGlobals } from './support/install-test-globals'

test('a draft reader may open it, but only an editor may choose the reviewed pair', async t => {
  const dom = new JSDOM('<main></main>', { url: 'http://localhost/' })
  const { window } = dom
  const restore = installTestGlobals({ window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true,
    HTMLElement: window.HTMLElement, Element: window.Element, navigator: window.navigator })
  const host = window.document.querySelector('main')!
  const root = createRoot(host)
  const query = new QueryClient({ defaultOptions: { mutations: { gcTime: 0, retry: false } } })
  t.after(async () => {
    await act(async () => root.unmount())
    query.clear()
    restore()
    window.close()
  })
  const requests: unknown[] = []
  const api = { post: async (path: string, body: unknown) => { requests.push({ path, body }) } } as unknown as ApiClient
  const file: PendingCoreFile = { role: 'identity', pageId: 'page', expectedPublishedVersionId: 'v4',
    publishedVersionNumber: 4, draft: { versionId: 'v9', versionNumber: 9, createdAt: '2026-12-15T12:00:00Z',
      authorType: 'user' } }
  const show = (canEdit: boolean, current = file) => act(async () => {
    root.render(
      <QueryClientProvider client={query}>
        <ApiClientProvider client={api}>
          <MemoryRouter>
            <AgentCoreDrafts agentId="agent" canEdit={canEdit} files={[current]} spaceId="space" />
          </MemoryRouter>
        </ApiClientProvider>
      </QueryClientProvider>,
    )
  })
  const labels = () => [...host.querySelectorAll('button')].map(button => button.textContent)
  await show(true, { ...file, draft: null })
  assert.deepEqual(labels(), [])
  assert.doesNotMatch(host.textContent!, /v9/)
  await show(false)
  assert.deepEqual(labels(), ['Open draft'])
  await show(true)
  assert.match(host.textContent!, /AGENTS.md v4.*draft v9/)
  assert.deepEqual(labels(), ['Open draft', 'Use this draft', 'Keep current version'])
  for (const [i, action] of ['publish_draft', 'keep_published'].entries()) {
    await act(async () => { host.querySelectorAll('button')[i + 1]!.click() })
    assert.deepEqual(requests[i], { path: '/api/v1/agents/agent/core-documents/reconcile',
      body: { role: 'identity', pageId: 'page', expectedPublishedVersionId: 'v4', expectedLatestVersionId: 'v9', action } })
  }
})
