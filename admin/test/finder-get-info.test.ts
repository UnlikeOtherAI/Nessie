import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { MemoryRouter } from 'react-router-dom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/',
})
const globals = {
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  MouseEvent: dom.window.MouseEvent,
  navigator: dom.window.navigator,
  window: dom.window,
}

const installDom = () => {
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

const restoreImportGlobals = installDom()
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { initializeLocalization, default: i18n } = await import('../src/i18n/i18n.js')
const { GetInfoDialog } = await import('../src/components/features/knowledge/finder/GetInfoDialog')
await initializeLocalization()
restoreImportGlobals()

const PAGE = '00000000-0000-4000-8000-000000000001'

const failedFile = (canRetryIndexing: boolean, taskId: string | null = null) => ({
  access: { canShare: false, mode: 'personal', shareCount: 0 },
  canRetryIndexing,
  counts: { documents: 0, files: 0, folders: 0, spreadsheets: 0 },
  createdAt: '2026-12-01T10:00:00.000Z',
  createdBy: 'user-1',
  home: { parentPath: [], rootKind: 'my_documents', spaceId: 'space-1', spaceName: 'My Documents' },
  id: PAGE,
  indexing: { indexed: 0, notIndexed: 1, pending: 0 },
  kind: 'file',
  mime: 'application/pdf',
  ownIndexing: { stage: 'extract', state: 'failed' },
  retainedVersions: 0,
  sizeBytes: '10',
  storageBytes: '10',
  target: 'page',
  taskId,
  title: 'contract.pdf',
  truncated: false,
  updatedAt: '2026-12-01T10:00:00.000Z',
})

const renderInfo = async (t: test.TestContext, info: ReturnType<typeof failedFile>, options: {
  onOpenTicket?: (taskId: string, projectId: string) => void
  readLink?: () => Promise<unknown>
} = {}) => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  t.after(() => {
    act(() => { root.unmount() })
    queryClient.clear()
    container.remove()
    restoreDom()
  })
  const api = {
    get: async (path: string) => path.endsWith('/info') ? info
      : path.endsWith('/public-link') && options.readLink ? options.readLink() : [],
  } as unknown as ApiClient

  await act(async () => {
    root.render(
      h(QueryClientProvider, { client: queryClient },
        h(ApiClientProvider, { client: api },
          h(MemoryRouter, null,
            h(GetInfoDialog, {
              onOpenTicket: options.onOpenTicket,
              onClose: () => undefined,
              onRetryIndexing: () => undefined,
              open: true,
              target: { kind: 'page', pageId: PAGE, title: 'contract.pdf', sharedByLink: Boolean(options.readLink) },
            }),
          ),
        ),
      ),
    )
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })

  const body = dom.window.document.body
  assert.ok(body.querySelector('[data-testid="get-info-list"]'), 'Get Info has loaded')
  return body
}

const retryOffered = async (t: test.TestContext, canRetryIndexing: boolean): Promise<boolean> => {
  const body = await renderInfo(t, failedFile(canRetryIndexing))
  return [...body.querySelectorAll('button')]
    .some((button) => button.textContent === i18n.t('knowledgeFinder:retry'))
}

test('Get Info offers Retry indexing to somebody who may run it', async (t) => {
  assert.equal(await retryOffered(t, true), true)
})

test('Get Info offers no Retry to somebody who may only read the item', async (t) => {
  assert.equal(await retryOffered(t, false), false)
})

test('Get Info opens a ticket in the folder’s own project', async (t) => {
  const folder = { ...failedFile(false, 'task-3'), kind: 'folder',
    home: { ...failedFile(false).home, rootKind: 'project', projectId: 'project-2' } }
  const opened: string[][] = []
  const body = await renderInfo(t, folder, { onOpenTicket: (...ids) => opened.push(ids) })
  const ticket = [...body.querySelectorAll('button')]
    .find(button => button.textContent === i18n.t('knowledgeFinder:openFolderTicket'))
  assert.ok(ticket)
  ticket.click()
  assert.deepEqual(opened, [['task-3', 'project-2']])
})

test('Get Info retries the link separately and identifies email access without claiming public access', async (t) => {
  let reads = 0
  const body = await renderInfo(t, failedFile(false), { readLink: async () => {
    if (++reads === 1) throw new Error('Link check failed')
    return { canManage: true, blockedBy: null, link: { download: { mode: 'email', available: true } } }
  } })
  const retry = [...body.querySelectorAll('button')].find(button => button.textContent === 'Retry link check')
  assert.ok(retry)
  assert.doesNotMatch(body.textContent ?? '', /Only you|anyone with the link/i)
  await act(async () => {
    retry.click()
    await new Promise(resolve => setTimeout(resolve, 30))
  })
  assert.equal(reads, 2)
  assert.match(body.textContent ?? '', /One email recipient/)
  assert.doesNotMatch(body.textContent ?? '', /Only you|anyone with the link|Retry link check/i)
})
