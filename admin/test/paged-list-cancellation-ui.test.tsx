import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { usePagedList } from '../src/facades/pagination/usePagedList'
import { LayerReadActivityProvider } from '../src/providers/LayerReadActivityProvider'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

type Attempt = { filter: string; aborted: boolean; completed: boolean; release: () => void }
type Reader = { id: string; filter: string; covered?: boolean }
type View = {
  attempts: Attempt[]
  container: HTMLElement
  render: (readers: Reader[]) => Promise<void>
  until: (condition: () => boolean, description: string) => Promise<void>
}

// Local rendered/real-loopback-HTTP evaluation only, never a CI or DB gate.
const withPages = async (run: (view: View) => Promise<void>) => {
  const attempts: Attempt[] = []
  const server = createServer((request, response) => {
    const filter = new URL(request.url!, 'http://fixture').searchParams.get('filter')!
    assert.equal(request.headers.authorization, 'Bearer fixture-token')
    const attempt: Attempt = { filter, aborted: false, completed: false, release: () => {
      if (response.destroyed) return
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ data: [{ id: filter, padding: 'x'.repeat(65_536) }],
        meta: { hasMore: false, nextCursor: null, prevCursor: null } }))
    } }
    response.on('finish', () => { attempt.completed = true })
    response.on('close', () => { if (!response.writableFinished) attempt.aborted = true })
    attempts.push(attempt)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const baseUrl = `http://127.0.0.1:${address.port}`
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: baseUrl })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  activateTeamContent({ apiOrigin: baseUrl, userId: 'reader', organizationId: 'org', teamId: 'team' })
  const client = new QueryClient({ defaultOptions: { queries: {
    retry: false, gcTime: Infinity, staleTime: Infinity,
  } } })
  const api = createApiClient({ baseUrl, token: 'fixture-token' })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const Page = ({ id, filter }: Reader) => {
    const page = usePagedList<{ id: string }>({ path: '/api/paged-fixture', queryKey: ['cancellation-fixture'],
      preferenceKey: 'cancellation-fixture', params: { filter } })
    return <div data-reader={id}>{page.items.map(row => row.id).join(',')}</div>
  }
  const render = async (readers: Reader[]) => act(async () => root.render(<QueryClientProvider client={client}>
    <ApiClientProvider client={api}><MemoryRouter>{readers.map(reader =>
      <LayerReadActivityProvider key={reader.id} covered={reader.covered ?? false}>
        <Page {...reader} />
      </LayerReadActivityProvider>)}</MemoryRouter></ApiClientProvider>
  </QueryClientProvider>))
  const until = async (condition: () => boolean, description: string) => {
    const deadline = Date.now() + 2_000
    while (!condition() && Date.now() < deadline) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    }
    assert.ok(condition(), `${description}; actual HTTP attempts: ${JSON.stringify(attempts)}`)
  }
  try { await run({ attempts, container, render, until }) }
  finally {
    await act(async () => root.unmount())
    client.clear()
    for (const attempt of attempts) attempt.release()
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    retireTeamContent()
    dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

test('removing one same-key reader preserves the actual HTTP read needed by its survivor', async () => {
  await withPages(async ({ attempts, container, render, until }) => {
    await render([{ id: 'covered-page', filter: 'shared' }, { id: 'global', filter: 'shared' }])
    await until(() => attempts.length === 1, 'two observers must share one actual request')
    await render([{ id: 'global', filter: 'shared' }])
    attempts[0]!.release()
    await until(() => container.querySelector('[data-reader="global"]')?.textContent === 'shared',
      'the surviving reader must receive the full result')
    assert.equal(attempts.length, 1)
    assert.equal(attempts[0]!.completed, true)
    assert.equal(attempts[0]!.aborted, false)
  })
})

test('covering the retained reader pauses its observer without cancelling its actual HTTP read', async () => {
  await withPages(async ({ attempts, container, render, until }) => {
    await render([{ id: 'page', filter: 'covered' }])
    await until(() => attempts.length === 1, 'the visible read must reach the actual server')
    await render([{ id: 'page', filter: 'covered', covered: true }])
    attempts[0]!.release()
    await until(() => container.querySelector('[data-reader="page"]')?.textContent === 'covered',
      'the covered retained observer must still receive its already-started result')
    assert.equal(attempts.length, 1)
    assert.equal(attempts[0]!.completed, true)
    assert.equal(attempts[0]!.aborted, false)
  })
})

test('unmounting the last paged reader aborts the held actual HTTP response before its body', async () => {
  await withPages(async ({ attempts, render, until }) => {
    await render([{ id: 'page', filter: 'unmounted' }])
    await until(() => attempts.length === 1, 'the abandoned read must first reach the server')
    await render([])
    await until(() => attempts[0]!.aborted, 'last observer removal must close the held response')
    assert.equal(attempts[0]!.completed, false)
  })
})

test('a filter switch aborts only the abandoned HTTP read and displays its successor', async () => {
  await withPages(async ({ attempts, container, render, until }) => {
    await render([{ id: 'page', filter: 'old' }])
    await until(() => attempts.length === 1, 'the original filter must reach the server')
    await render([{ id: 'page', filter: 'new' }])
    await until(() => attempts.length === 2, 'the new key must start its own read')
    attempts[1]!.release()
    await until(() => container.querySelector('[data-reader="page"]')?.textContent === 'new',
      'only the successor may populate the current view')
    await until(() => attempts[0]!.aborted, 'the superseded key must close its held response')
    assert.equal(attempts[0]!.completed, false)
    assert.equal(attempts[1]!.aborted, false)
    assert.equal(attempts[1]!.completed, true)
  })
})
