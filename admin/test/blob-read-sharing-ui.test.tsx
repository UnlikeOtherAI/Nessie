import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { blobCacheKey, clearBlobCache, peekBlobUrl } from '../src/lib/blob-cache'
import { useAuthedObjectUrlStateFromPath } from '../src/hooks/useAuthedFile'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

type PendingRead = { complete: (response: Response) => void; signal: AbortSignal | null | undefined }

const withReaders = async (run: (view: {
  reads: PendingRead[]
  render: (ids: string[], token?: string) => Promise<void>
  text: () => string
  settle: () => Promise<void>
}) => Promise<void>) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://fixture.test/' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const reads: PendingRead[] = []
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
    fetch: (_url: unknown, init?: RequestInit) => new Promise<Response>((complete) => {
      reads.push({ complete, signal: init?.signal })
    }) })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const createUrl = URL.createObjectURL
  const revokeUrl = URL.revokeObjectURL
  let sequence = 0
  URL.createObjectURL = (blob) => {
    assert.ok(blob instanceof Blob)
    assert.equal(blob.type, 'image/png', 'the caller still pins the MIME before making a URL')
    return `blob:review-${++sequence}`
  }
  URL.revokeObjectURL = () => {}
  activateTeamContent({ apiOrigin: 'https://fixture.test', organizationId: 'org', userId: 'reader', teamId: 'one' })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const Probe = ({ id, token }: { id: string; token: string }) => {
    const state = useAuthedObjectUrlStateFromPath('/api/users/reader/avatar', token, 'image/png')
    return <span>{id}:{state.url ?? (state.error ? 'error' : 'loading')} </span>
  }
  const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) }) }
  try {
    await run({ reads, settle, text: () => dom.window.document.body.textContent ?? '',
      render: async (ids, token = 'token') => {
        await act(async () => root.render(<>{ids.map(id => <Probe id={id} key={id} token={token} />)}</>))
        await settle()
      } })
  } finally {
    await act(async () => root.unmount())
    clearBlobCache()
    retireTeamContent()
    URL.createObjectURL = createUrl
    URL.revokeObjectURL = revokeUrl
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
  }
}

test('six mounted avatar readers share one request and a surviving reader completes after unmount', async () => {
  await withReaders(async view => {
    await view.render(['a', 'b', 'c', 'd', 'e', 'f'])
    assert.equal(view.reads.length, 1)
    await view.render(['b'])
    assert.equal(view.reads[0]!.signal?.aborted, false)
    await act(async () => { view.reads[0]!.complete(new Response('picture', {
      headers: { 'content-type': 'text/html' },
    })) })
    await view.settle()
    const cached = peekBlobUrl(blobCacheKey('/api/users/reader/avatar', 'image/png'))
    assert.ok(cached)
    assert.equal(view.text().trim(), `b:${cached}`)
    await view.render(['b', 'g'])
    assert.equal(view.reads.length, 1, 'a later mount still uses the existing completed cache')
    assert.equal(view.text().trim(), `b:${cached} g:${cached}`)
  })
})

test('retiring a generation prevents a delayed old response from painting or filling the new cache', async () => {
  await withReaders(async view => {
    await view.render(['a'])
    const old = view.reads[0]!
    retireTeamContent()
    clearBlobCache()
    activateTeamContent({ apiOrigin: 'https://fixture.test', organizationId: 'org', userId: 'reader', teamId: 'two' })
    await view.render(['a'])
    assert.equal(old.signal?.aborted, true)
    assert.equal(view.reads.length, 2)
    await act(async () => { view.reads[1]!.complete(new Response('current')) })
    await view.settle()
    const current = view.text()
    await act(async () => { old.complete(new Response('obsolete')) })
    await view.settle()
    assert.equal(view.text(), current)
    assert.equal(peekBlobUrl(blobCacheKey('/api/users/reader/avatar', 'image/png')), 'blob:review-1')
  })
})
