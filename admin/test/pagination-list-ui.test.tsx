import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { PaginationMeta } from '@nessie/schemas'
import { usePagedList, type PagedList } from '../src/facades/pagination/usePagedList'
import { PaginationFooter } from '../src/components/shared/PaginationFooter'
import { WorkflowTemplateDetail } from '../src/components/features/workflows/WorkflowTemplateDetail'
import type { WorkflowInstallationRecord, WorkflowTemplateRecord } from '../src/lib/api-client'
import { activateTeamContent, readTeamContentContext, retireTeamContent, runInTeamContent } from '../src/lib/team-content-context'

const meta = (nextCursor: string | null, prevCursor: string | null = null): PaginationMeta =>
  ({ hasMore: nextCursor !== null, nextCursor, prevCursor })
const boundary = '2026-10-16T10:00:00.000Z|70000000-0000-4000-8000-000000000010'
const previousBoundary = '2026-10-16T10:00:00.000Z|70000000-0000-4000-8000-000000000011'

const withView = async <T extends { id: string } = { id: string }>(read: ApiClient['getPage'], run: (view: {
  current: () => PagedList<T>
  container: HTMLElement
  router: ReturnType<typeof createMemoryRouter>
  settle: () => Promise<void>
  remount: () => Promise<void>
}) => Promise<void>, options: { entry?: string; limit?: number; params?: Record<string, string | undefined>
  render?: (list: PagedList<T>) => React.ReactNode } = {}) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://fixture.test/' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  activateTeamContent({ apiOrigin: 'https://fixture.test', userId: 'reader', organizationId: 'org', teamId: 'team' })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 300_000 } } })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  let current: PagedList<T>
  const Probe = () => {
    current = usePagedList<T>({ path: '/api/task-sets', queryKey: ['pagination-ui'], limit: options.limit,
      preferenceKey: 'pagination-ui', labelMode: 'page', params: options.params })
    return <>{options.render?.(current) ?? <><p>{current.label}</p>
      <div>{current.items.map(row => <span key={row.id}>{row.id}</span>)}</div></>}
      <PaginationFooter {...current} /></>
  }
  const makeRouter = (entry: string) => createMemoryRouter([{ path: '/', element: <Probe /> }], { initialEntries: [entry] })
  let router = makeRouter(options.entry ?? '/?limit=10')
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

test('the template owner reaches installation 137, retains total and selection on reload, and labels an absent total honestly', async () => {
  const at = '2026-10-16T09:00:00.000Z'
  const template: WorkflowTemplateRecord = { id: '70000000-0000-4000-8000-000000000001',
    organizationId: '70000000-0000-4000-8000-000000000002', name: 'Shared workflow', version: 1,
    graph: { steps: [] }, triggers: [], variableSchema: {}, bindingSchema: {}, requiredEnvironmentTemplateIds: [],
    createdByActorType: 'user', createdByActorId: 'reader', createdAt: at, updatedAt: at }
  const rows: WorkflowInstallationRecord[] = Array.from({ length: 137 }, (_, index) => ({
    id: `${String(index + 1).padStart(8, '0')}-0000-4000-8000-000000000001`,
    organizationId: template.organizationId, workflowTemplateId: template.id, workflowTemplateVersion: 1,
    status: 'active', active: true, resolvedBindings: {}, config: {}, concurrency: {},
    createdByActorType: 'user', createdByActorId: 'reader', createdAt: at, updatedAt: at,
  }))
  let includeTotal = true
  const read = (async (path: string) => {
    const query = new URL(path, 'https://fixture.test').searchParams
    const boundaryIndex = rows.findIndex(row => row.id === query.get('cursor'))
    const start = query.get('direction') === 'backward' ? Math.max(0, boundaryIndex - 25) : boundaryIndex + 1
    const data = rows.slice(start, start + 25)
    return { data, meta: { ...meta(start + data.length < rows.length ? data.at(-1)!.id : null,
      start > 0 ? data[0].id : null), ...(includeTotal ? { total: rows.length } : {}) } }
  }) as ApiClient['getPage']
  const selected: string[] = []
  await withView<WorkflowInstallationRecord>(read, async view => {
    const total = () => view.container.querySelector('[data-testid="workflow-template-installation-total"]')!.textContent
    assert.equal(total(), '137 total')
    assert.equal(view.current().items.length, 25)
    for (let page = 1; page <= 5; page++) {
      await act(async () => view.current().onPageChange(page))
      await view.settle()
    }
    assert.equal(total(), '137 total')
    assert.equal(view.current().items.length, 12)
    assert.equal(view.current().canNext, false)
    const last = [...view.container.querySelectorAll('ul[aria-label="Installations"] button')].at(-1)!
    await act(async () => (last as HTMLButtonElement).click())
    assert.deepEqual(selected, [rows[136].id])
    await view.remount()
    assert.equal(view.current().items.at(-1)?.id, rows[136].id)
    assert.equal(new URLSearchParams(view.router.state.location.search).get('installation'), rows[136].id)
    includeTotal = false
    await act(async () => { await view.current().query.refetch() })
    await view.settle()
    assert.equal(total(), 'Results on this page: 12')
    assert.ok(!view.container.textContent!.includes('12 total'))
    await act(async () => view.current().onPageChange(4))
    await view.settle()
    assert.equal(view.current().items[0]?.id, rows[100].id)
    assert.equal(total(), 'Results on this page: 25')
  }, { entry: `/?limit=25&installation=${rows[136].id}`, limit: 25,
    render: list => <WorkflowTemplateDetail canEdit={false} installations={list.items} installationsTotal={list.total}
      isInstalling={false} onInstall={() => {}} onEdit={() => {}} onSelectInstallation={id => selected.push(id)}
      selectedInstallationId={rows[136].id} template={template} /> })
})

test('equivalent filter insertion order shares one mounted paged-list HTTP read', async () => {
  const reads: string[] = []
  const server = createServer((request, response) => {
    reads.push(request.url!)
    response.setHeader('Content-Type', 'application/json')
    response.end(JSON.stringify({ data: [], meta: meta(null) }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const read = (async (path: string) => (await fetch(`http://127.0.0.1:${address.port}${path}`)).json()) as ApiClient['getPage']
  const EquivalentReader = () => {
    usePagedList({ path: '/api/task-sets', queryKey: ['pagination-ui'], preferenceKey: 'pagination-ui',
      params: { q: 'fixture', status: 'active', teamId: 'selected-team' } })
    return null
  }
  try {
    await withView(read, async view => {
      for (let attempt = 0; attempt < 100 && !view.current().query.isSuccess; attempt++) await view.settle()
      assert.equal(view.current().query.isSuccess, true)
      await view.settle()
      assert.equal(reads.length, 1, 'two mounted hooks for the same filters must deduplicate the HTTP request')
      const query = new URL(reads[0], 'https://fixture.test').searchParams
      assert.equal(query.get('teamId'), 'selected-team')
      assert.equal(query.get('status'), 'active')
      assert.equal(query.get('q'), 'fixture')
      await view.remount()
      assert.equal(reads.length, 1, 'the existing five-minute fresh result is reused')
    }, { params: { teamId: 'selected-team', status: 'active', q: 'fixture' }, render: () => <EquivalentReader /> })
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
})
