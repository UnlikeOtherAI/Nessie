import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'

import { installTestGlobals } from './support/install-test-globals.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

await initializeTestLocalization()

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/channels/inbox/mail/mailbox/acc-1',
})

const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  localStorage: dom.window.localStorage,
  MouseEvent: dom.window.MouseEvent,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  requestAnimationFrame: (callback: FrameRequestCallback) =>
    setTimeout(() => callback(Date.now()), 0) as unknown as number,
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  window: dom.window,
}

const restoreAfterImport = installTestGlobals(domGlobals)
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { MemoryRouter } = await import('react-router-dom')
const { projectKeys } = await import('../src/facades/projects/keys.js')
const { LocalBackProvider } = await import('../src/navigation/LocalBackContext.js')
const { ToastProvider } = await import('../src/providers/ToastProvider.js')
const { CreateTicketFromMailDialog } = await import('../src/components/features/connected-mail/MailBridgeDialogs.js')
;(globalThis as typeof globalThis & { React: typeof React }).React = React
restoreAfterImport()

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const makeProject = (
  id: string, name: string, overrides: { archivedAt?: string | null; viewerCanWrite?: boolean } = {}
) => ({
  id,
  name,
  avatarEmoji: null,
  avatarAttachmentId: null,
  description: null,
  organizationId: ORG_ID,
  memberCount: 2,
  archivedAt: overrides.archivedAt ?? null,
  ...(overrides.viewerCanWrite !== undefined ? { viewerCanWrite: overrides.viewerCanWrite } : {}),
})

test('MARATHON-BUG-059: CreateTicketFromMailDialog only lists writable projects and shows empty state when none exist', async (t) => {
  t.after(installTestGlobals(domGlobals))
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const queries = new QueryClient({
    defaultOptions: {
      queries: { refetchOnMount: false, refetchOnWindowFocus: false, retry: false, staleTime: Infinity },
    },
  })
  const api = createApiClient({ baseUrl: 'http://localhost:5454', token: 'fixture' })

  const readOnlyProject = makeProject('22222222-2222-4222-8222-222222222221', 'Public Read Only', { viewerCanWrite: false })
  const archivedProject = makeProject('22222222-2222-4222-8222-222222222222', 'Archived Project', {
    archivedAt: '2026-12-01T00:00:00.000Z',
    viewerCanWrite: true,
  })
  const writableProject = makeProject('22222222-2222-4222-8222-222222222223', 'Writable Project', { viewerCanWrite: true })
  queries.setQueryData(projectKeys.all, [readOnlyProject, archivedProject, writableProject])

  const renderDialog = async () => {
    await act(async () => {
      root.render(
        h(QueryClientProvider, { client: queries },
          h(ApiClientProvider, { client: api },
            h(MemoryRouter, null,
              h(LocalBackProvider, null,
                h(ToastProvider, null,
                  h(CreateTicketFromMailDialog, {
                    address: { accountId: 'acc-1', source: 'mailbox' },
                    defaultTitle: 'Customer follow-up',
                    hasAttachments: false,
                    onClose: () => undefined,
                    open: true,
                    threadId: 'thread-1',
                  })))))),
      )
    })
  }

  try {
    await renderDialog()

    const select = dom.window.document.querySelector('select') as HTMLSelectElement | null
    assert.ok(select, 'expected project select when a writable project exists')
    const options = Array.from(select.options).map((option) => ({ value: option.value, label: option.textContent }))
    assert.deepEqual(options, [{ value: writableProject.id, label: 'Writable Project' }])
    assert.equal(select.value, writableProject.id)

    const submitButton = dom.window.document.querySelector('button[type="submit"]') as HTMLButtonElement | null
    assert.ok(submitButton)
    assert.equal(submitButton.disabled, false)

    // When the selected project is no longer writable, clear selection, disable submit, and show empty state.
    await act(async () => {
      queries.setQueryData(projectKeys.all, [readOnlyProject, archivedProject])
      // Let the observer notification reach React before act flushes the dialog update.
      await new Promise<void>(resolve => notifyManager.schedule(resolve))
    })

    assert.equal(dom.window.document.querySelectorAll('select').length, 0)
    const status = dom.window.document.querySelector('[role="status"]')
    assert.ok(status)
    assert.match(status.textContent ?? '', /write access/i)
    const disabledSubmit = dom.window.document.querySelector('button[type="submit"]') as HTMLButtonElement | null
    assert.ok(disabledSubmit)
    assert.equal(disabledSubmit.disabled, true)
  } finally {
    await act(async () => { root.unmount() })
    await new Promise((resolve) => setTimeout(resolve, 20))
    queries.clear()
    container.remove()
  }
})
