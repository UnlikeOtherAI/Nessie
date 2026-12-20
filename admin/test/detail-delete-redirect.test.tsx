import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError, ApiClientProvider, type ApiClient, type UserStatusRecord } from '@nessie/client-core'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'

import type { AgentRecord } from '../src/lib/api-client'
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
const { act, createElement: h, useState } = React
const { createRoot } = await import('react-dom/client')
const { AgentDeleteDialog } = await import('../src/components/features/agents/AgentDeleteDialog')
const { ConfirmMutationDialog } = await import('../src/components/shared/ConfirmMutationDialog')
const { agentKeys } = await import('../src/facades/agents/keys')
const { useApiMutation } = await import('../src/facades/shared/api-hooks')
const { useOpenRoute } = await import('../src/navigation/useOpenRoute')
const { StatusDetailPage } = await import('../src/pages/settings/StatusDetailPage')
restoreImportGlobals()

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)) })

const clickButton = (selector: string) => {
  const button = dom.window.document.querySelector<HTMLButtonElement>(selector)
  assert.ok(button, `expected button matching ${selector}`)
  button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
}

const sampleAgent = {
  id: 'agent-1',
  name: 'Helper',
} as unknown as AgentRecord

const sampleStatus: UserStatusRecord = {
  activeNow: false,
  agentEnabled: false,
  agentInstructions: null,
  clearAfterMinutes: null,
  createdAt: '2026-12-20T10:00:00.000Z',
  emoji: '🌴',
  id: 'status-1',
  isActive: false,
  label: 'Out of office',
  manualExpiresAt: null,
  organizationId: 'org-1',
  rules: [],
  schedules: [],
  updatedAt: '2026-12-20T10:00:00.000Z',
  userId: 'user-1',
}

test('AgentDeleteDialog still triggers post-delete navigation when awaited invalidation unmounts it', async (t) => {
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
  t.after(() => {
    act(() => { root.unmount() })
    container.remove()
    retireTeamContent()
    restoreDom()
  })

  let deleted = false
  let latestPath = ''
  const api = {
    delete: async (path: string) => {
      assert.equal(path, '/api/v1/agents/agent-1?deleteDocuments=true')
      deleted = true
      return undefined
    },
    get: async () => {
      if (deleted) throw new ApiClientError('Not found', 'NOT_FOUND', 404)
      return sampleAgent
    },
  } as unknown as ApiClient

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  const LocationProbe = () => {
    const location = useLocation()
    latestPath = `${location.pathname}${location.search}`
    return null
  }

  const DetailHost = () => {
    const navigate = useOpenRoute()
    const [open, setOpen] = useState(true)
    const query = useQuery({
      queryFn: () => api.get<AgentRecord>('/api/v1/agents/agent-1'),
      queryKey: [...agentKeys.all, 'agent-1', 'detail'],
    })
    if (!query.data) return h('div', { 'data-testid': 'not-found' }, 'Not found')
    return open
      ? h(AgentDeleteDialog, {
        agent: query.data,
        onClose: () => setOpen(false),
        onDeleted: () => void navigate('/admin/agents', { replace: true }),
      })
      : null
  }

  await act(async () => {
    root.render(
      h(QueryClientProvider, { client: queryClient },
        h(ApiClientProvider, { client: api },
          h(MemoryRouter, { initialEntries: ['/admin/agents/agent-1?tab=advanced'] },
            h(LocationProbe),
            h(Routes, null,
              h(Route, { element: h(DetailHost), path: '/admin/agents/:agentId' }),
              h(Route, { element: h('div', null, 'Agents list'), path: '/admin/agents' }),
            ),
          ),
        ),
      ),
    )
  })
  await settle()
  assert.equal(latestPath, '/admin/agents/agent-1?tab=advanced')

  await act(async () => { clickButton('[data-testid="confirm-dialog-confirm"]') })
  await settle()

  assert.equal(deleted, true)
  assert.equal(latestPath, '/admin/agents')
})

test('ConfirmMutationDialog still invokes onSuccess when awaited invalidation unmounts the child mutation owner', async (t) => {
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
  t.after(() => {
    act(() => { root.unmount() })
    container.remove()
    retireTeamContent()
    restoreDom()
  })

  let deleted = false
  let latestPath = ''
  const api = {
    delete: async () => {
      deleted = true
      return { ok: true }
    },
    get: async () => (deleted ? null : { id: 'inst-1', name: 'Widget' }),
  } as unknown as ApiClient

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  const LocationProbe = () => {
    const location = useLocation()
    latestPath = location.pathname
    return null
  }

  const ChildEditor = ({ onDeleted }: { onDeleted: () => void }) => {
    const [open, setOpen] = useState(true)
    const remove = useApiMutation<unknown, string>({
      invalidateOnSettled: [['site-agent-detail']],
      mutationFn: (client, id) => client.delete(`/api/v1/comms/site-agents/${id}`),
      waitForInvalidation: true,
    })
    return h(ConfirmMutationDialog, {
      confirmLabel: 'Delete',
      errorFallback: 'Failed',
      mutation: remove,
      onClose: () => setOpen(false),
      onSuccess: onDeleted,
      open,
      title: 'Delete widget?',
      variables: 'inst-1',
    })
  }

  const DetailHost = () => {
    const navigate = useOpenRoute()
    const query = useQuery({
      queryFn: () => api.get<{ id: string; name: string } | null>('/api/v1/comms/site-agents/inst-1'),
      queryKey: ['site-agent-detail'],
    })
    if (!query.data) return h('div', null, 'Not found')
    return h(ChildEditor, { onDeleted: () => void navigate('/admin/site-agents', { replace: true }) })
  }

  await act(async () => {
    root.render(
      h(QueryClientProvider, { client: queryClient },
        h(ApiClientProvider, { client: api },
          h(MemoryRouter, { initialEntries: ['/admin/site-agents/inst-1'] },
            h(LocationProbe),
            h(Routes, null,
              h(Route, { element: h(DetailHost), path: '/admin/site-agents/:id' }),
              h(Route, { element: h('div', null, 'Site agents'), path: '/admin/site-agents' }),
            ),
          ),
        ),
      ),
    )
  })
  await settle()
  assert.equal(latestPath, '/admin/site-agents/inst-1')

  await act(async () => { clickButton('[data-testid="confirm-dialog-confirm"]') })
  await settle()

  assert.equal(deleted, true)
  assert.equal(latestPath, '/admin/site-agents')
})

test('StatusDetailPage navigates back to /admin/personal/status after deleting a status', async (t) => {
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
  t.after(() => {
    act(() => { root.unmount() })
    container.remove()
    retireTeamContent()
    restoreDom()
  })

  let deleted = false
  let latestPath = ''
  const api = {
    delete: async (path: string) => {
      assert.equal(path, '/api/v1/identity/statuses/status-1')
      deleted = true
      return { ok: true }
    },
    get: async (path: string) => {
      if (path === '/api/v1/identity/statuses') return deleted ? [] : [sampleStatus]
      return []
    },
  } as unknown as ApiClient

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  const LocationProbe = () => {
    const location = useLocation()
    latestPath = location.pathname
    return null
  }

  await act(async () => {
    root.render(
      h(QueryClientProvider, { client: queryClient },
        h(ApiClientProvider, { client: api },
          h(MemoryRouter, { initialEntries: ['/admin/personal/status/status-1'] },
            h(LocationProbe),
            h(Routes, null,
              h(Route, { element: h(StatusDetailPage), path: '/admin/personal/status/:statusId' }),
              h(Route, { element: h('div', null, 'Statuses list'), path: '/admin/personal/status' }),
            ),
          ),
        ),
      ),
    )
  })
  await settle()
  assert.equal(latestPath, '/admin/personal/status/status-1')

  const deleteButton = [...dom.window.document.querySelectorAll('button')].find((button) =>
    button.className.includes('danger') || button.textContent?.includes('deleteStatus') || button.textContent?.includes('Delete status'))
  assert.ok(deleteButton, 'expected Delete status button')
  await act(async () => {
    deleteButton.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  })
  await settle()

  await act(async () => { clickButton('[data-testid="confirm-dialog-confirm"]') })
  await settle()

  assert.equal(deleted, true)
  assert.equal(latestPath, '/admin/personal/status')
})
