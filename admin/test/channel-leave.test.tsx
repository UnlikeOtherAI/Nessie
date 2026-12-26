import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { MemoryRouter, useLocation } from 'react-router-dom'

import type { ChannelRecord } from '../src/lib/api-client'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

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
const { DetailsLeaveChannel } = await import(
  '../src/components/features/channels/details/DetailsLeaveChannel'
)
const { DetailsGeneral } = await import(
  '../src/components/features/channels/details/DetailsGeneral'
)
restoreImportGlobals()

const channel = { id: 'channel-1', label: 'launch', type: 'standard' } as unknown as ChannelRecord

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })

const click = (element: Element | null | undefined) => {
  assert.ok(element, 'expected a button')
  element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
}

const leaveChannelAlone = () => h(DetailsLeaveChannel, { channel, currentUserId: 'user-1' })

const mount = async (t: test.TestContext, api: ApiClient, first = leaveChannelAlone()) => {
  const restoreDom = installDom()
  activateTeamContent({
    apiOrigin: 'http://localhost',
    organizationId: 'org-1',
    teamId: 'team-1',
    userId: 'user-1',
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  t.after(() => {
    act(() => { root.unmount() })
    queryClient.clear()
    container.remove()
    retireTeamContent()
    restoreDom()
  })

  const seen = { path: '' }
  const LocationProbe = () => {
    seen.path = useLocation().pathname
    return null
  }

  const render = (node: ReturnType<typeof h>) => act(async () => {
    root.render(
      h(QueryClientProvider, { client: queryClient },
        h(ApiClientProvider, { client: api },
          h(MemoryRouter, { initialEntries: ['/channels/channel-1/info'] },
            h(LocationProbe),
            node,
          ),
        ),
      ),
    )
  })
  await render(first)
  return { container, render, seen }
}

const leaveButton = (container: Element) =>
  [...container.querySelectorAll('button')].find((button) => button.textContent === 'Leave channel')

test('Leave channel asks first, removes only the reader and closes the conversation', async (t) => {
  const deleted: string[] = []
  const { container, seen } = await mount(t, {
    delete: async (path: string) => { deleted.push(path) },
  } as unknown as ApiClient)

  await act(async () => { click(leaveButton(container)) })
  await settle()
  assert.deepEqual(deleted, [], 'pressing the button only asks')
  assert.match(dom.window.document.body.textContent ?? '', /Leave channel\?/)

  await act(async () => {
    click(dom.window.document.querySelector('[data-testid="confirm-dialog-confirm"]'))
  })
  await settle()

  assert.deepEqual(deleted, ['/api/v1/messaging/channels/channel-1/members/user-1'])
  assert.equal(seen.path, '/channels')
})

test('a refused leave says so and stays on the conversation', async (t) => {
  const { container, seen } = await mount(t, {
    delete: async () => { throw new Error('refused') },
  } as unknown as ApiClient)

  await act(async () => { click(leaveButton(container)) })
  await settle()
  await act(async () => {
    click(dom.window.document.querySelector('[data-testid="confirm-dialog-confirm"]'))
  })
  await settle()

  assert.ok(container.querySelector('[role="alert"]'), 'the refusal is shown')
  assert.equal(seen.path, '/channels/channel-1/info')
})

const general = (id: string, label: string) => h(DetailsGeneral, {
  agentCount: 0,
  agentTools: [],
  channel: {
    id, label, scope: 'standalone', type: 'standard', viewerCanManage: true, viewerIsMember: true,
    visibility: 'public',
  } as unknown as ChannelRecord,
  currentUserId: 'user-1',
  onOpenFiles: () => undefined,
  onOpenTool: () => undefined,
  peopleCount: 2,
  threadId: null,
})

test('General draws one room form and one Leave channel, also after moving to another room', async (t) => {
  const { container, render } = await mount(t, {} as ApiClient, general('channel-1', 'launch'))
  const drawn = () => ({
    leave: [...container.querySelectorAll('button')].filter((button) => button.textContent === 'Leave channel').length,
    names: [...container.querySelectorAll('input')].map((input) => input.value)
      .filter((value) => value === 'launch' || value === 'operations'),
  })
  assert.deepEqual(drawn(), { leave: 1, names: ['launch'] })

  // Two siblings sharing a key once left the last room's form on screen beside the new one.
  await render(general('channel-2', 'operations'))
  assert.deepEqual(drawn(), { leave: 1, names: ['operations'] })
})
