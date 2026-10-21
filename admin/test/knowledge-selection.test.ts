import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { useKnowledgeNavigation, type KnowledgeNavigation } from '../src/components/features/knowledge/useKnowledgeNavigation'
import { useKnowledgeRouteSelection } from '../src/components/features/knowledge/useKnowledgeRouteSelection'

const setup = async (initial: string, scope?: string) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const api = { get: async () => ({ space: { id: 'agent-docs', canRead: true } }) } as unknown as ApiClient
  const root = createRoot(dom.window.document.getElementById('root')!)
  let latest: KnowledgeNavigation
  let navigate: ReturnType<typeof useNavigate>
  const Harness = () => {
    navigate = useNavigate()
    const state = useKnowledgeNavigation({ navigate, scopeSpaceId: scope })
    useKnowledgeRouteSelection(state, scope)
    latest = state
    return h('div', null, state.selectedSpaceId ?? state.selectedRoot?.kind ?? 'root')
  }
  const paths = ['/knowledge-base/spaces/:spaceId/*', '/knowledge-base/agents/:agentId/*',
    '/knowledge-base/views/:productView', '/projects/:projectId/docs/spaces/:spaceId/*', '*']
  await act(async () => root.render(h(QueryClientProvider, { client },
    h(ApiClientProvider, { client: api }, h(MemoryRouter, { initialEntries: [initial] },
      h(Routes, null, ...paths.map((path) => h(Route, { key: path, path, element: h(Harness) }))))))))
  return {
    state: () => latest!,
    go: async (to: string | number) => { await act(async () => {
      if (typeof to === 'number') await navigate!(to); else await navigate!(to)
    }) },
    change: async (action: (state: KnowledgeNavigation) => void) => { await act(async () => action(latest!)) },
    close: async () => {
      await act(async () => root.unmount()); client.clear(); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('cold space link, browser Back/Forward and reload all select the URL-owned space', async () => {
  const h = await setup('/knowledge-base/spaces/alpha/items/folder/document')
  try {
    assert.equal(h.state().selectedSpaceId, 'alpha')
    await h.go('/knowledge-base/spaces/beta')
    assert.equal(h.state().selectedSpaceId, 'beta')
    await h.go(-1); assert.equal(h.state().selectedSpaceId, 'alpha')
    await h.go(1); assert.equal(h.state().selectedSpaceId, 'beta')
  } finally { await h.close() }
  const reload = await setup('/knowledge-base/spaces/beta')
  try { assert.equal(reload.state().selectedSpaceId, 'beta') } finally { await reload.close() }
})
test('project Docs route and agent Docs resolve their existing selection owners', async () => {
  const project = await setup('/projects/project/docs/spaces/project-docs')
  try { assert.equal(project.state().selectedSpaceId, 'project-docs') } finally { await project.close() }
  const agent = await setup('/knowledge-base/agents/agent')
  try {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
    assert.deepEqual(agent.state().selectedRoot, { kind: 'agent-space', agentId: 'agent', spaceId: 'agent-docs' })
  } finally { await agent.close() }
})
test('an embedded scope retains its local document/editor state instead of following an unrelated URL', async () => {
  const h = await setup('/knowledge-base/spaces/foreign', 'fixed-agent-space')
  try {
    assert.equal(h.state().selectedSpaceId, 'fixed-agent-space')
    await h.change((state) => { state.openPagePath(['folder', 'document']); state.openCreate('folder', 'Draft') })
    await h.go('/knowledge-base/latest')
    assert.equal(h.state().selectedSpaceId, 'fixed-agent-space')
    assert.deepEqual(h.state().pagePath, ['folder', 'document'])
    assert.deepEqual(h.state().editor, { mode: 'create', parentPageId: 'folder', initialTitle: 'Draft' })
  } finally { await h.close() }
})
