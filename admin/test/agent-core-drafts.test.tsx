import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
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
  let failure = 0
  const api = { post: async (path: string, body: unknown) => {
    requests.push({ path, body })
    if (failure) throw new ApiClientError('Failed', 'TEST', failure)
  } } as unknown as ApiClient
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
  assert.deepEqual(labels(), ['Open draft', 'Use draft v9', 'Keep current version'])
  const click = async (index: number) => act(async () => {
    host.querySelectorAll('button')[index]!.click()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  await click(1)
  assert.match(host.textContent!, /A person saved draft v9.*2026.*Use draft v9\?/)
  assert.deepEqual(labels(), ['Open draft', 'Confirm', 'Cancel'])
  await show(true, { ...file, draft: { ...file.draft!, versionNumber: 10, versionId: 'v10' } })
  assert.deepEqual(labels(), ['Open draft', 'Use draft v10', 'Keep current version'])
  assert.equal(requests.length, 0, 'refresh invalidates an open confirmation')
  await show(true)
  for (const [i, action] of ['publish_draft', 'keep_published'].entries()) {
    await click(i + 1)
    await click(1)
    assert.deepEqual(requests[i], { path: '/api/v1/agents/agent/core-documents/reconcile',
      body: { role: 'identity', pageId: 'page', expectedPublishedVersionId: 'v4', expectedLatestVersionId: 'v9', action } })
  }
  for (const [status, copy] of [[403, /permission/], [409, /file may have changed/], [503, /Something went wrong/]] as const) {
    failure = status
    await click(1)
    await click(1)
    assert.match(host.querySelector('[role=alert]')!.textContent!, copy)
    assert.equal(labels().includes('Retry'), status === 503)
  }
  failure = 0
  await click(3)
  assert.deepEqual(requests.at(-1), requests[0])
  assert.equal(host.querySelector('[role=alert]'), null)
})
