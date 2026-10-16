import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { PaginationMeta } from '@nessie/schemas'
import { usePagedList, type PagedList } from '../src/facades/pagination/usePagedList'
import { PaginationFooter } from '../src/components/shared/PaginationFooter'
import { activateTeamContent, readTeamContentContext, retireTeamContent, runInTeamContent } from '../src/lib/team-content-context'

const meta = (nextCursor: string | null, prevCursor: string | null = null): PaginationMeta =>
  ({ hasMore: nextCursor !== null, nextCursor, prevCursor })
const boundary = '2026-10-16T10:00:00.000Z|70000000-0000-4000-8000-000000000010'
const previousBoundary = '2026-10-16T10:00:00.000Z|70000000-0000-4000-8000-000000000011'

const withView = async (read: ApiClient['getPage'], run: (view: {
  current: () => PagedList<{ id: string }>
  container: HTMLElement
  router: ReturnType<typeof createMemoryRouter>
  settle: () => Promise<void>
  remount: () => Promise<void>
}) => Promise<void>) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://fixture.test/' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  activateTeamContent({ apiOrigin: 'https://fixture.test', userId: 'reader', organizationId: 'org', teamId: 'team' })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  let current: PagedList<{ id: string }>
  const Probe = () => {
    current = usePagedList<{ id: string }>({ path: '/api/task-sets', queryKey: ['pagination-ui'],
      preferenceKey: 'pagination-ui', labelMode: 'page' })
    return <><p>{current.label}</p><div>{current.items.map(row => <span key={row.id}>{row.id}</span>)}</div>
      <PaginationFooter {...current} /></>
  }
  const makeRouter = (entry: string) => createMemoryRouter([{ path: '/', element: <Probe /> }], { initialEntries: [entry] })
  let router = makeRouter('/?limit=10')
  const mount = () => root.render(<QueryClientProvider client={client}>
    <ApiClientProvider client={{ getPage: read } as ApiClient}><RouterProvider router={router} /></ApiClientProvider>
  </QueryClientProvider>)
  const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) }) }
  try {
    await act(async () => mount())
    await settle()
    await run({ current: () => current, container, get router() { return router }, settle,
      remount: async () => {
        const entry = router.state.location.pathname + router.state.location.search
        router.dispose()
        router = makeRouter(entry)
        await act(async () => mount())
        await settle()
      } })
  } finally {
    await act(async () => root.unmount())
    router.dispose()
    client.clear()
    retireTeamContent()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
  }
}

test('page-local labels retain server Previous, old keyset URLs, empty continuation, Back and reload', async () => {
  const reads: string[] = []
  const read = (async (path: string) => {
    reads.push(path)
    const query = new URL(path, 'https://fixture.test').searchParams
    if (!query.has('cursor') || query.get('direction') === 'backward') return { data: [], meta: meta(boundary) }
    return { data: [{ id: 'Visible task set' }], meta: meta(null, previousBoundary) }
  }) as ApiClient['getPage']
  await withView(read, async view => {
    assert.match(view.container.textContent!, /Results on this page: 0/)
    assert.equal(view.current().canNext, true)
    await act(async () => view.current().onPageChange(1))
    await view.settle()
    assert.equal(view.current().items[0]?.id, 'Visible task set')
    assert.match(view.container.textContent!, /Results on this page: 1/)
    assert.ok(!view.container.textContent!.includes('11–11'))
    assert.equal(new URLSearchParams(view.router.state.location.search).get('cursor'), boundary)
    await view.remount()
    assert.equal(view.current().items[0]?.id, 'Visible task set')
    await act(async () => view.current().onPageChange(0))
    await view.settle()
    assert.ok(reads.some(path => new URL(path, 'https://fixture.test').searchParams.get('direction') === 'backward'))
    assert.equal(view.current().items.length, 0)
    assert.equal(view.current().canNext, true)
    await act(async () => { await view.router.navigate(-1) })
    await view.settle()
    assert.equal(view.current().items[0]?.id, 'Visible task set')
    await act(async () => view.current().onPageSizeChange(50))
    await view.settle()
    const changed = new URLSearchParams(view.router.state.location.search)
    assert.equal(changed.get('limit'), '50')
    assert.equal(changed.get('cursor'), null)
    assert.equal(changed.get('direction'), null)
  })
})

test('an empty deleted-boundary page retains the explicit route back to the first page', async () => {
  const read = (async (path: string) => {
    const query = new URL(path, 'https://fixture.test').searchParams
    return query.has('cursor') ? { data: [], meta: meta(null) } : { data: [], meta: meta(boundary) }
  }) as ApiClient['getPage']
  await withView(read, async view => {
    await act(async () => view.current().onPageChange(1))
    await view.settle()
    assert.equal(view.current().canPrevious, true)
    await act(async () => view.current().onPageChange(0))
    await view.settle()
    assert.equal(new URLSearchParams(view.router.state.location.search).get('cursor'), null)
    assert.equal(view.current().canNext, true)
  })
})

test('a late page from a retired team cannot become a successful query', async () => {
  let finish: () => void = () => {}
  const pending = new Promise<void>(resolve => { finish = resolve })
  let context: ReturnType<typeof readTeamContentContext> | undefined
  const read = (async () => {
    context ??= readTeamContentContext()
    return runInTeamContent(context, async () => { await pending; return { data: [{ id: 'Retired team title' }], meta: meta(null) } })
  }) as ApiClient['getPage']
  await withView(read, async view => {
    await act(async () => retireTeamContent())
    await act(async () => finish())
    await view.settle()
    assert.equal(view.current().query.isSuccess, false)
    assert.equal(view.current().items.length, 0)
    assert.ok(!view.container.textContent!.includes('Retired team title'))
  })
})
