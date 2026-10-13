import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'

import type { RunSteeringInputView } from '../src/facades/runs/steering'
import type { RunThinkingLog } from '../src/facades/threads/thinking'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { overlayHostIn } from './support/overlay-host'

/**
 * A finished run's thought process, reopened from a message it posted
 * (`useThoughtProcessDialog` → `openPostedRun`): every row the live dialog
 * shows, read from the full log — the person who directed the run where it
 * read them, the viewer's steer it never read with "Send to the chat" — and
 * nothing to write into. A viewer the log answers 404 is told the record is
 * not theirs to read, and nothing else.
 */

const ME = '00000000-0000-4000-8000-000000000022'
const ANNA = '00000000-0000-4000-8000-000000000023'
const AGENT = '00000000-0000-4000-8000-000000000003'
const RUN = '00000000-0000-4000-8000-000000000001'
const THREAD = '00000000-0000-4000-8000-000000000002'
const READ_MESSAGE = '00000000-0000-4000-8000-000000000105'
const STEER = '00000000-0000-4000-8000-000000000401'
const T = '2026-10-12T08:00:00.000Z'

const dropped: RunSteeringInputView = {
  chunkId: null, content: 'Nech to v eurech, ne v korunách.', createdAt: T, dropReason: 'paused', id: STEER,
  runId: RUN, state: 'dropped',
}

const LOG: RunThinkingLog = {
  entries: [
    { content: 'Reading the receipts folder first.', createdAt: T, id: '1', kind: 'reasoning' },
    { content: 'executor_terminal_run: ls ~/Receipts/2026-09', createdAt: T, id: '2', kind: 'tool' },
    { authorUserId: ANNA, content: 'Makita je moje, tu vynech.', createdAt: T, id: '3', kind: 'message',
      messageId: READ_MESSAGE },
    { content: 'Leaving the Makita receipt out of the totals.', createdAt: T, id: '4', kind: 'reasoning' },
  ],
  run: { agentId: AGENT, id: RUN, rootMessageId: null, status: 'completed' },
  steeringInputs: [dropped],
  truncated: false,
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/channels',
})

const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { ThoughtProcessDialog } = await import('../src/components/features/channels/ThoughtProcessDialog')

// Every file in this package's UI suite shares one process, so the DOM globals
// are installed for the duration of a mount and removed again on unmount.
const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  KeyboardEvent: dom.window.KeyboardEvent,
  MouseEvent: dom.window.MouseEvent,
  navigator: dom.window.navigator,
  window: dom.window,
}

type Calls = { gets: string[]; posts: Array<{ body: unknown; path: string }> }

const mount = async (thinking: () => Promise<RunThinkingLog>) => {
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(domGlobals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const calls: Calls = { gets: [], posts: [] }
  const apiClient = {
    get: async (path: string) => {
      calls.gets.push(path)
      if (path === `/api/threads/${THREAD}/runs/${RUN}/thinking`) return thinking()
      if (path === '/api/users') {
        return [{ channelIds: [], createdAt: T, displayName: 'Anna Novák', email: 'anna@example.test', id: ANNA,
          role: 'member', updatedAt: T }]
      }
      return null
    },
    post: async (path: string, body: unknown) => {
      calls.posts.push({ body, path })
      return { message: { id: 'posted' }, pendingAgentInvites: [] }
    },
  } as unknown as ApiClient
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity, retry: false }, queries: { gcTime: Infinity } },
  })
  const session = {
    me: { user: { displayName: 'Ondřej Rafaj', id: ME, roleIds: [], superAdmin: false } },
  } as unknown as AuthSessionContextValue

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(h(QueryClientProvider, { client: queryClient },
      h(ApiClientProvider, { client: apiClient },
        h(AuthSessionContext.Provider, { value: session },
          h(ThoughtProcessDialog, {
            agent: { id: AGENT, name: 'Maxis', role: 'Bookkeeper' },
            agentName: 'Maxis',
            // Handed in as it is on every feed; a finished run never draws it.
            composer: () => h('form', { 'data-testid': 'steer-composer' }),
            entry: { agentId: AGENT, content: '', rootMessageId: null, runId: RUN, thinking: [] },
            onClose: () => undefined,
            streaming: false,
            threadId: THREAD,
            token: null,
          })))))
  })
  const settle = () => act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  await settle()
  const dialog = () => overlayHostIn(dom.window.document).querySelector('[data-testid="thought-process-dialog"]')
  return {
    calls,
    dialog,
    click: async (target: Element) => {
      await act(async () => {
        target.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      await settle()
    },
    unmount: async () => {
      await act(async () => root.unmount())
      container.remove()
      queryClient.clear()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('a finished record shows who directed the run, the steer it never read, and no composer', async () => {
  const view = await mount(async () => LOG)
  try {
    const dialog = view.dialog()
    assert.ok(dialog, 'the dialog is open')
    const rows = [...dialog.querySelectorAll('[data-testid="thought-person-row"]')]
    assert.equal(rows.length, 2)
    const [read, unread] = rows
    // The chat message the run read: its author's name and words, where it was read.
    assert.match(read?.textContent ?? '', /Anna Novák/)
    assert.match(read?.textContent ?? '', /Makita je moje, tu vynech\./)
    assert.equal(read?.getAttribute('data-pending'), null)
    // The viewer's own steer the run was paused before reading: why, and the chat.
    assert.match(unread?.textContent ?? '', /Ondřej Rafaj/)
    assert.match(unread?.textContent ?? '', /Nech to v eurech, ne v korunách\./)
    assert.equal(unread?.querySelector('[data-testid="thought-steer-unread"]')?.textContent,
      'Maxis was paused before reading this')
    assert.equal(dialog.querySelectorAll('[data-testid="thought-process-tool"]').length, 1)
    assert.equal(dialog.querySelector('[data-testid="steer-composer"]'), null, 'nothing to write into')
    assert.equal(dialog.querySelector('footer')?.textContent?.trim(),
      'Maxis is no longer working on this — this is the complete record.')

    const send = unread?.querySelector('[data-testid="thought-steer-send-to-chat"]')
    assert.ok(send, '"Send to the chat" is offered')
    assert.equal(send.textContent, 'Send to the chat')
    await view.click(send)
    assert.deepEqual(view.calls.posts, [{
      body: { clientMessageId: STEER, content: dropped.content },
      path: `/api/threads/${THREAD}/messages`,
    }], 'posted once, under the steer\'s own key, into the run\'s exchange')
    assert.ok(view.dialog()?.querySelector('[data-testid="thought-steer-sent"]'))
  } finally {
    await view.unmount()
  }
})

test('a record the viewer may not read says so, and nothing else', async () => {
  const view = await mount(async () => {
    throw new ApiClientError('Run not found', 'RUN_NOT_FOUND', 404)
  })
  try {
    const dialog = view.dialog()
    assert.ok(dialog)
    assert.equal(dialog.querySelector('[data-testid="thought-process-withheld"]')?.textContent,
      'This thought process isn’t available to you.')
    assert.equal(dialog.querySelectorAll('[data-testid="thought-person-row"]').length, 0)
    assert.equal(dialog.querySelector('footer'), null, 'no status line, no composer')
    assert.equal(view.calls.gets.filter((path) => path.endsWith('/thinking')).length, 1, 'a 404 is not asked again')
  } finally {
    await view.unmount()
  }
})

test('a fresh dialog reads the sent receipt without offering another send', async () => {
  const view = await mount(async () => ({
    ...LOG, steeringInputs: [{ ...dropped, sentMessageId: READ_MESSAGE, sentToChatAt: T }],
  }))
  try {
    const dialog = view.dialog()
    assert.ok(dialog)
    assert.equal(dialog.querySelector('[data-testid="thought-steer-sent"]')?.textContent?.trim(), 'Sent to the chat')
    assert.equal(dialog.querySelector('[data-testid="thought-steer-send-to-chat"]'), null)
    assert.deepEqual(view.calls.posts, [], 'reading a receipt never sends a message')
  } finally {
    await view.unmount()
  }
})
