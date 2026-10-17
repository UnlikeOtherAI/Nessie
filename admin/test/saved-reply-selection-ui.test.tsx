import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import { SavedReplySpaceSelector } from '../src/components/features/comms/SavedReplySpaceSelector'
import { useCreateSavedReply, useTeamReplySpaceSelection } from '../src/facades/comms-saved-replies/hooks'
import { useCreateKnowledgeSpace, type KnowledgeSpaceRecord } from '../src/facades/knowledge/hooks'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

const uuid = (value: number) => `${String(value).padStart(8, '0')}-0000-4000-8000-000000000001`
const teamId = uuid(1_001), foreignTeamId = uuid(1_002), projectId = uuid(1_003)
const space = (id: string, name: string, team = teamId): KnowledgeSpaceRecord => KnowledgeSpaceResponseSchema.parse({
  id, name, teamId: team, projectId, organizationId: uuid(1_004), ownerAgentId: null,
  description: null, metadata: null, writeRestricted: false, memberUserIds: [], memberAgentIds: [],
  canWrite: true, canManageAccess: true, visibility: 'team', sensitivityTier: 'normal',
  createdBy: 'fixture-reader', deletedAt: null, sourceRef: `knowledge:space:${id}`,
  visibilityReason: 'Selected team', policyChainTrace: [],
  createdAt: '2026-10-16T10:00:00.000Z', updatedAt: '2026-10-16T10:00:00.000Z',
})

const withSelection = async (entry: string, run: (view: {
  current: () => ReturnType<typeof useTeamReplySpaceSelection>
  create: () => Promise<void>
  save: () => Promise<void>
  requests: Array<{ method: string; path: string; body: Record<string, unknown> }>
  router: ReturnType<typeof createMemoryRouter>
  container: HTMLElement
  settle: () => Promise<void>
  remount: () => Promise<void>
}) => Promise<void>) => {
  const rows = Array.from({ length: 237 }, (_, index) => space(uuid(index + 1), `Space ${index + 1}`))
  const created = space(uuid(300), 'New reply home')
  const requests: Array<{ method: string; path: string; body: Record<string, unknown> }> = []
  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, 'http://fixture.test')
    let raw = ''
    for await (const chunk of request) raw += chunk.toString()
    const body = raw ? JSON.parse(raw) as Record<string, unknown> : {}
    requests.push({ method: request.method!, path: request.url!, body })
    response.setHeader('content-type', 'application/json')
    const send = (data: unknown, meta?: unknown) => response.end(JSON.stringify({ data, ...(meta ? { meta } : {}) }))
    if (url.pathname === '/api/knowledge-base/spaces' && request.method === 'GET') {
      assert.equal(url.searchParams.get('teamOwnedOnly'), 'true')
      const cursor = url.searchParams.get('cursor')
      const start = cursor ? rows.findIndex(row => row.id === cursor) + 1 : 0
      const limit = Number(url.searchParams.get('limit'))
      const data = rows.slice(start, start + limit)
      send(data, { hasMore: start + limit < rows.length,
        nextCursor: start + limit < rows.length ? data.at(-1)!.id : null,
        prevCursor: start ? data[0]!.id : null, total: rows.length })
    } else if (url.pathname === '/api/knowledge-base/spaces' && request.method === 'POST') {
      assert.equal(body.teamId, teamId)
      rows.unshift(created)
      send(created)
    } else if (request.method === 'GET' && url.pathname.startsWith('/api/knowledge-base/spaces/')) {
      const id = url.pathname.split('/').at(-1)!
      send(id === uuid(999) ? space(id, 'Foreign reply home', foreignTeamId) : rows.find(row => row.id === id))
    } else if (request.method === 'POST' && url.pathname.endsWith('/pages')) {
      send({ id: uuid(400), spaceId: url.pathname.split('/')[4], ...body })
    } else {
      response.statusCode = 404
      response.end(JSON.stringify({ error: { code: 'UNEXPECTED_FIXTURE_REQUEST', message: request.url } }))
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const origin = `http://127.0.0.1:${address.port}`
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: origin })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  activateTeamContent({ apiOrigin: origin, userId: 'reader', organizationId: uuid(1_004), teamId })
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity, staleTime: 300_000 }, mutations: { gcTime: Infinity },
  } })
  const api = createApiClient({ baseUrl: origin, token: null })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  let current: ReturnType<typeof useTeamReplySpaceSelection>
  let create: () => Promise<void>, save: () => Promise<void>
  const Probe = () => {
    current = useTeamReplySpaceSelection(teamId)
    const createSpace = useCreateKnowledgeSpace(), createReply = useCreateSavedReply()
    create = async () => {
      const result = await createSpace.mutateAsync({ name: created.name, teamId, projectId, visibility: 'team' })
      current.selectCreatedSpace(result.id)
    }
    save = async () => {
      assert.ok(current.selectedSpace)
      await createReply.mutateAsync({ space: current.selectedSpace, page: { title: 'New reply', body: 'Reply body' } })
    }
    return <><p data-testid="selected">{current.selectedSpace?.name ?? 'No selection'}</p>
      <SavedReplySpaceSelector spaces={current.spaces} selectedSpace={current.selectedSpace}
        value={current.selectedSpace?.id ?? ''} onChange={current.selectSpace} /></>
  }
  const makeRouter = (url: string) => createMemoryRouter([{ path: '/', element: <Probe /> }], { initialEntries: [url] })
  let router = makeRouter(entry)
  const mount = () => root.render(<QueryClientProvider client={client}>
    <ApiClientProvider client={api}><RouterProvider router={router} /></ApiClientProvider>
  </QueryClientProvider>)
  const settle = async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
  }
  try {
    await act(async () => mount())
    for (let attempt = 0; attempt < 20 && !current!.spaces.query.isSuccess; attempt++) await settle()
    await run({ current: () => current, create: () => create(), save: () => save(), requests,
      get router() { return router }, container, settle, remount: async () => {
        const url = router.state.location.pathname + router.state.location.search
        router.dispose()
        router = makeRouter(url)
        client.clear()
        await act(async () => mount())
        await settle(); await settle()
      } })
  } finally {
    await act(async () => root.unmount())
    router.dispose(); client.clear(); retireTeamContent()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

test('create on page two resets its canonical cursor, selects the new home and preserves reply target, Back and reload',
  async () => {
    const params = new URLSearchParams({ 'reply-spaces-scope': teamId, 'reply-spaces-page': '1',
      'reply-spaces-cursor': uuid(25), 'reply-space': uuid(26) })
    await withSelection(`/?${params}`, async view => {
      assert.equal(view.current().selectedSpace?.id, uuid(26))
      assert.equal(view.current().spaces.total, 237)
      assert.equal(view.requests.length, 1, 'bounded arrival, no owning detail needed for the visible selection')
      await act(async () => view.create())
      await view.settle(); await view.settle()
      assert.equal(view.current().selectedSpace?.id, uuid(300))
      assert.equal(view.current().spaces.page, 0)
      assert.equal(view.current().spaces.total, 238)
      const createdUrl = view.router.state.location.search
      assert.equal(new URLSearchParams(createdUrl).get('reply-spaces-cursor'), null)
      assert.equal(new URLSearchParams(createdUrl).get('reply-space'), uuid(300))
      assert.equal(view.requests.filter(row => row.method === 'GET').length, 2)
      await act(async () => view.save())
      await view.settle()
      assert.equal(view.requests.find(row => row.path.endsWith('/pages'))?.path,
        `/api/knowledge-base/spaces/${uuid(300)}/pages`)
      await act(async () => { await view.router.navigate(-1) })
      await view.settle()
      assert.equal(view.current().selectedSpace?.id, uuid(26))
      assert.equal(view.current().spaces.page, 1)
      await act(async () => { await view.router.navigate(`/${createdUrl}`) })
      await view.settle()
      await view.remount()
      assert.equal(view.current().selectedSpace?.id, uuid(300))
      assert.equal(view.container.querySelector('select')?.value, uuid(300))
    })
  })

test('an explicit off-page selection uses one canonical entitled detail; a foreign result never becomes a write target',
  async () => {
    await withSelection(`/?reply-space=${uuid(237)}`, async view => {
      for (let attempt = 0; attempt < 20 && !view.current().selectedSpace; attempt++) await view.settle()
      assert.equal(view.current().selectedSpace?.id, uuid(237))
      assert.equal(view.current().spaces.items.length, 25)
      assert.equal(view.requests.length, 2)
      assert.equal(view.container.querySelector('select')?.value, uuid(237))
      assert.equal(view.container.querySelector('option:checked')?.textContent, 'Space 237')
      await act(async () => { await view.router.navigate(`/?reply-space=${uuid(999)}`) })
      for (let attempt = 0; attempt < 20 && !view.current().selectionQuery.isError; attempt++) await view.settle()
      assert.equal(view.current().selectionQuery.isError, true)
      assert.equal(view.current().selectedSpace, undefined)
      assert.ok(!view.container.textContent?.includes('Foreign reply home'))
      await assert.rejects(view.save())
      assert.equal(view.requests.filter(row => row.method === 'POST').length, 0)
    })
  })

test('a late create completion from a retired team cannot change the selected URL', async () => {
  await withSelection('/', async view => {
    const selectedBefore = view.router.state.location.search
    retireTeamContent()
    assert.throws(() => view.current().selectCreatedSpace(uuid(300)))
    assert.equal(view.router.state.location.search, selectedBefore)
    assert.equal(view.requests.filter(row => row.method === 'POST').length, 0)
  })
})
