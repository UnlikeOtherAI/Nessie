import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError, type ApiClient } from '@nessie/client-core'
import type { DocumentStreamDetailResponse } from '@nessie/schemas'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/channels/channel-1',
})
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { ApiClientProvider } = await import('@nessie/client-core')
const { useDocumentStreams } = await import('../src/facades/threads/document-stream.js')

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const threadId = '00000000-0000-4000-8000-000000000001'
const runId = '00000000-0000-4000-8000-000000000002'
const sessionId = '00000000-0000-4000-8000-000000000003'
const agentId = '00000000-0000-4000-8000-000000000004'
const markdown = '# Authorised document\n\nVisible to this reader.'
const detailPath = `/api/v1/messaging/threads/${threadId}/document-streams/${sessionId}`

const detail: DocumentStreamDetailResponse = {
  lastSeq: 0,
  markdown,
  offset: markdown.length,
  session: {
    agentId,
    chars: markdown.length,
    errorReason: null,
    pageId: null,
    published: false,
    runId,
    sessionId,
    startedAt: '2026-08-31T12:00:00.000Z',
    status: 'streaming',
    target: {
      parentPageId: null,
      parentTitle: null,
      spaceId: null,
      spaceName: null,
    },
    title: 'Authorised document',
    versionNumber: null,
  },
}

const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  navigator: dom.window.navigator,
  window: dom.window,
}

type DocumentStreamController = ReturnType<typeof useDocumentStreams>

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const withController = async (
  get: ApiClient['get'],
  run: (
    controller: () => DocumentStreamController,
    container: HTMLElement,
    switchThread: (id: string) => Promise<void>,
  ) => Promise<void>,
) => {
  const previousGlobals = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(domGlobals)) {
    previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }

  const unavailable = async () => {
    throw new Error('Unexpected mutation')
  }
  const apiClient = {
    delete: unavailable,
    get,
    patch: unavailable,
    post: unavailable,
    put: unavailable,
  } as unknown as ApiClient
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  let current: DocumentStreamController | null = null
  const Probe = ({ id }: { id: string }) => {
    current = useDocumentStreams(id)
    return h('output', null, JSON.stringify(current.documentSessions))
  }
  const controller = () => {
    assert.ok(current)
    return current
  }
  const switchThread = async (id: string) => {
    await act(async () => root.render(h(
      QueryClientProvider,
      { client: queryClient },
      h(ApiClientProvider, { client: apiClient }, h(Probe, { id })),
    )))
  }

  try {
    await switchThread(threadId)
    await run(controller, container, switchThread)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    queryClient.clear()
    for (const [key, descriptor] of previousGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

test('public composition paints live deltas without fetching an edit snapshot', async () => {
  const get: ApiClient['get'] = async () => {
    throw new Error('Public composition must not wait for a snapshot read')
  }
  await withController(get, async (controller) => {
    await act(async () => {
      controller().handleDocumentFrame('stream.document.start', { mode: 'compose', runId, sessionId })
      controller().handleDocumentFrame('stream.document.delta', { content: '# Title', offset: 0, seq: 1, sessionId })
      controller().handleDocumentFrame('stream.document.delta', { content: '\n\nBody', offset: 7, seq: 2, sessionId })
      await settle()
    })
    assert.equal(controller().documentStore.read(sessionId)?.markdown, '# Title\n\nBody')
    assert.equal(controller().documentStore.read(sessionId)?.status, 'streaming')
  })
})

test('an entitled viewer hydrates a restricted frame from authorised detail', async () => {
  const calls: string[] = []
  const get: ApiClient['get'] = async <TData,>(path: string): Promise<TData> => {
    calls.push(path)
    assert.equal(path, detailPath)
    return detail as TData
  }

  await withController(get, async (controller, container) => {
    await act(async () => {
      controller().handleDocumentFrame('stream.document.start', {
        restricted: true,
        runId,
        sessionId,
      })
      await settle()
    })

    assert.deepEqual(calls, [detailPath])
    assert.equal(controller().documentSessions.length, 1)
    assert.equal(controller().documentStore.read(sessionId)?.markdown, markdown)
    assert.match(container.textContent ?? '', /Authorised document/)
  })
})

for (const request of ['detail', 'bootstrap'] as const) {
  test(`a delayed previous-thread ${request} cannot populate the newly selected thread`, async () => {
    const nextThread = '00000000-0000-4000-8000-000000000005'
    const nextSession = '00000000-0000-4000-8000-000000000006'
    const nextDetail = {
      ...detail, markdown: '# Thread B', offset: 10,
      session: { ...detail.session, sessionId: nextSession, title: 'Thread B' },
    }
    let release: ((value: unknown) => void) | undefined
    const calls: string[] = []
    const get: ApiClient['get'] = async <TData,>(path: string): Promise<TData> => {
      calls.push(path)
      if (path.startsWith(`/api/v1/messaging/threads/${threadId}/`)) {
        return new Promise((resolve) => { release = resolve }) as Promise<TData>
      }
      return nextDetail as TData
    }
    await withController(get, async (controller, container, switchThread) => {
      await act(async () => {
        if (request === 'bootstrap') controller().bootstrapDocuments()
        else controller().handleDocumentFrame('stream.document.start', { restricted: true, runId, sessionId })
        await settle()
      })
      await switchThread(nextThread)
      await act(async () => {
        controller().handleDocumentFrame('stream.document.start', {
          restricted: true, runId, sessionId: nextSession,
        })
        await settle()
      })
      await act(async () => {
        release?.(request === 'bootstrap' ? { sessions: [detail.session] } : detail)
        await settle()
        await settle()
      })
      assert.deepEqual(controller().documentSessions.map((entry) => entry.sessionId), [nextSession])
      assert.equal(controller().documentStore.read(sessionId), undefined)
      assert.equal(controller().documentStore.read(nextSession)?.markdown, '# Thread B')
      assert.doesNotMatch(container.textContent ?? '', /Authorised document/)
      assert.equal(calls.filter((path) => path.startsWith(`/api/v1/messaging/threads/${threadId}/`)).length, 1)
    })
  })
}

test('an unentitled viewer drops a restricted frame after detail returns 404', async () => {
  const calls: string[] = []
  const get: ApiClient['get'] = async <TData,>(path: string): Promise<TData> => {
    calls.push(path)
    throw new ApiClientError('Not found', 'NOT_FOUND', 404)
  }

  await withController(get, async (controller, container) => {
    await act(async () => {
      controller().handleDocumentFrame('stream.document.start', {
        restricted: true,
        runId,
        sessionId,
      })
      await settle()
    })

    assert.deepEqual(calls, [detailPath])
    assert.deepEqual(controller().documentSessions, [])
    assert.equal(controller().documentStore.read(sessionId), undefined)
    assert.equal(container.textContent, '[]')
  })
})

test('completion repairs a live session and exposes the final saved document', async () => {
  let saved = false
  const get: ApiClient['get'] = async <TData,>(path: string): Promise<TData> => {
    assert.equal(path, detailPath)
    return (saved ? {
      ...detail,
      session: {
        ...detail.session, status: 'saved', pageId: 'page-1', versionNumber: 1, published: true,
        target: { ...detail.session.target, spaceId: 'space-1', spaceName: 'Documents' },
      },
    } : detail) as TData
  }
  await withController(get, async (controller) => {
    await act(async () => {
      controller().handleDocumentFrame('stream.document.start', { restricted: true, runId, sessionId })
      await settle()
    })
    assert.equal(controller().documentStore.read(sessionId)?.status, 'streaming')
    saved = true
    await act(async () => {
      controller().handleDocumentFrame('stream.document.done', { restricted: true, runId, sessionId })
      await settle()
    })
    const entry = controller().documentStore.read(sessionId)
    assert.equal(entry?.status, 'saved')
    assert.equal(entry?.result?.pageId, 'page-1')
    assert.equal(entry?.result?.spaceId, 'space-1')
    assert.equal(entry?.markdown, markdown)
  })
})

test('completion waits for a pending earlier detail then refreshes the final state', async () => {
  let release: ((value: DocumentStreamDetailResponse) => void) | undefined
  let calls = 0
  const get: ApiClient['get'] = async <TData,>(path: string): Promise<TData> => {
    assert.equal(path, detailPath)
    calls += 1
    if (calls === 1) {
      return new Promise<DocumentStreamDetailResponse>((resolve) => { release = resolve }) as Promise<TData>
    }
    return {
      ...detail,
      session: { ...detail.session, status: 'saved', pageId: 'page-1', versionNumber: 1 },
    } as TData
  }
  await withController(get, async (controller) => {
    await act(async () => {
      controller().handleDocumentFrame('stream.document.start', { restricted: true, runId, sessionId })
      await settle()
    })
    await act(async () => {
      controller().handleDocumentFrame('stream.document.done', { restricted: true, runId, sessionId })
      release?.(detail)
      await settle()
      await settle()
    })
    assert.equal(calls, 2)
    assert.equal(controller().documentStore.read(sessionId)?.status, 'saved')
  })
})

test('an edit continues updating after an ambiguous snapshot without replaying its buffered splice', async () => {
  const base = 'Old title\nOld body'
  let text = 'New title\nOld body'
  let release: ((value: DocumentStreamDetailResponse) => void) | undefined
  let calls = 0
  const get: ApiClient['get'] = async <TData,>(): Promise<TData> => {
    calls += 1
    if (calls === 1) return new Promise((resolve) => { release = resolve }) as Promise<TData>
    return { ...detail, markdown: text, offset: text.length } as TData
  }
  await withController(get, async (controller) => {
    await act(async () => {
      controller().handleDocumentFrame('stream.document.start', { mode: 'edit', runId, sessionId })
      await settle()
      controller().handleDocumentFrame('stream.document.edit', { editIndex: 0, offset: 0, removeLength: 3, sessionId })
      controller().handleDocumentFrame('stream.document.delta', { content: 'New', offset: 0, seq: 1, sessionId })
      release?.({ ...detail, markdown: text, offset: text.length })
      await settle()
    })
    assert.equal(controller().documentStore.read(sessionId)?.markdown, text)
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    assert.equal(calls, 2, 'one later read settles ambiguous buffered frames')
    assert.notEqual(controller().documentStore.read(sessionId)?.markdown, base)
    text = 'New title\nUpdated body'
    await act(async () => {
      controller().handleDocumentFrame('stream.document.edit', { editIndex: 1, offset: 10, removeLength: 3, sessionId })
      controller().handleDocumentFrame('stream.document.delta', { content: 'Updated', offset: 10, seq: 2, sessionId })
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    assert.equal(controller().documentStore.read(sessionId)?.markdown, text)
    assert.equal(controller().documentStore.read(sessionId)?.status, 'streaming')
  })
})

test('a delayed live splice after a zero-watermark snapshot does not duplicate its text', async () => {
  const text = 'New title\nBody'
  let calls = 0
  const get: ApiClient['get'] = async <TData,>(): Promise<TData> => {
    calls += 1
    return { ...detail, markdown: text, offset: text.length } as TData
  }
  await withController(get, async (controller) => {
    await act(async () => {
      controller().handleDocumentFrame('stream.document.start', { mode: 'edit', runId, sessionId })
      await settle()
    })
    await act(async () => {
      controller().handleDocumentFrame('stream.document.edit', { editIndex: 0, offset: 0, removeLength: 3, sessionId })
      controller().handleDocumentFrame('stream.document.delta', { content: 'New', offset: 0, seq: 1, sessionId })
    })
    assert.equal(controller().documentStore.read(sessionId)?.markdown, text, 'no speculative splice into opaque snapshot')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)) })
    assert.equal(controller().documentStore.read(sessionId)?.markdown, text)
    assert.equal(calls, 3, 'one coalesced frame repair, then one quiet definitive read')
  })
})

test('unrestricted saved completion refreshes final bytes after an earlier edit read', async () => {
  let release: ((value: DocumentStreamDetailResponse) => void) | undefined
  let calls = 0
  const finalText = '**Start date:** 12 October\n\n**Status legend:** Ready'
  const get: ApiClient['get'] = async <TData,>(): Promise<TData> => {
    calls += 1
    if (calls === 1) return new Promise((resolve) => { release = resolve }) as Promise<TData>
    return { ...detail, markdown: finalText, offset: finalText.length,
      session: { ...detail.session, status: 'saved', pageId: 'page-1', versionNumber: 2,
        target: { ...detail.session.target, spaceId: 'space-1' } } } as TData
  }
  await withController(get, async (controller) => {
    await act(async () => {
      controller().handleDocumentFrame('stream.document.start', { mode: 'edit', runId, sessionId })
      await settle()
      controller().handleDocumentFrame('stream.document.edit', { editIndex: 0, offset: 0, removeLength: 5, sessionId })
      controller().handleDocumentFrame('stream.document.delta', { content: 'Ready', offset: 0, seq: 1, sessionId })
      controller().handleDocumentFrame('stream.document.done', { chars: finalText.length, pageId: 'page-1',
        published: true, sessionId, spaceId: 'space-1', versionNumber: 2 })
      assert.notEqual(controller().documentStore.read(sessionId)?.status, 'saved', 'final bytes have not been read yet')
      release?.({ ...detail, markdown: 'nothing ready yet', offset: 17 })
      await settle()
      await settle()
    })
    assert.equal(calls, 2)
    assert.equal(controller().documentStore.read(sessionId)?.markdown, finalText)
    assert.equal(controller().documentStore.read(sessionId)?.status, 'saved')
    assert.equal(controller().documentStore.read(sessionId)?.result?.versionNumber, 2)
  })
})
