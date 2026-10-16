import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AgentDirectoryRecordSchema, AgentMenuRecordSchema } from '@nessie/schemas'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { agentKeys } from '../src/facades/agents/keys'
import { useAgentMenu } from '../src/facades/agents/menu-navigation'
import { useSavedProductRead } from '../src/hooks/useSavedProductRead'

const key = agentKeys.menu('visible')
const schema = AgentMenuRecordSchema.array()
const agent = { id: '11111111-1111-4111-8111-111111111111', name: 'Saved agent', role: 'Assistant', channelIds: [] }

test('saved menu metadata survives pending/transient reads, resolves live and disappears on refusal', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  client.setQueryData(key, [agent])
  const root = createRoot(dom.window.document.getElementById('root')!)
  let source: { data: unknown; error: unknown } = { data: undefined, error: null }
  const Menu = () => {
    const data = useSavedProductRead(key, schema, source, agentKeys.all)
    return h('div', null, data?.map((row) => row.name).join(', ') ?? '')
  }
  const draw = () => {
    client.getQueryCache().build(client, { queryKey: agentKeys.all }).setState({
      data: source.data, error: source.error instanceof Error ? source.error : null,
    })
    root.render(h(QueryClientProvider, { client }, h(Menu)))
  }
  try {
    await act(async () => draw())
    assert.equal(dom.window.document.getElementById('root')!.textContent, 'Saved agent')
    source = { data: undefined, error: Object.assign(new Error('Unavailable'), { status: 503 }) }
    await act(async () => draw())
    assert.equal(dom.window.document.getElementById('root')!.textContent, 'Saved agent')
    source = { data: [{ ...agent, name: 'Live agent', owner: { displayName: 'Forbidden profile' } }], error: null }
    await act(async () => draw())
    assert.equal(dom.window.document.getElementById('root')!.textContent, 'Live agent')
    assert(!JSON.stringify(client.getQueryData(key)).includes('Forbidden profile'))
    source = { ...source, error: Object.assign(new Error('Refused'), { status: 403 }) }
    await act(async () => draw())
    assert.equal(dom.window.document.getElementById('root')!.textContent, '')
    assert.equal(client.getQueryData(key), undefined)
    source = { data: [{ ...agent, name: 'Captured before refusal' }], error: null }
    client.getQueryCache().build(client, { queryKey: agentKeys.all }).setState({ data: source.data, error: null })
    const RefusedBeforePassiveEffect = () => {
      useSavedProductRead(key, schema, source, agentKeys.all)
      useLayoutEffect(() => {
        client.getQueryCache().find({ queryKey: agentKeys.all, exact: true })!.setState({
          data: undefined, error: Object.assign(new Error('Refused'), { status: 403 }), status: 'error',
        })
        client.removeQueries({ queryKey: key, exact: true })
      }, [])
      return null
    }
    await act(async () => root.render(h(QueryClientProvider, { client }, h(RefusedBeforePassiveEffect))))
    assert.equal(client.getQueryData(key), undefined, 'an old passive effect cannot revive a refused source')
  } finally {
    await act(async () => root.unmount())
    client.clear(); dom.window.close()
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})

test('actual agent menus save the shared compact directory and restore both scopes while it is held', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const makeClient = () => new QueryClient({ defaultOptions: {
    queries: { gcTime: Infinity, retry: false, staleTime: Infinity }, mutations: { gcTime: Infinity },
  } })
  const clients = [makeClient(), makeClient()]
  const at = '2026-10-16T09:00:00.000Z'
  const record = { ...agent, status: 'idle', visibility: 'team', lastActivityAt: at,
    todosEnabled: false, createdAt: at, updatedAt: at }
  const directory = AgentDirectoryRecordSchema.array().parse([
    { ...record, ownerUserId: '44444444-4444-4444-8444-444444444444',
      owner: { userId: '44444444-4444-4444-8444-444444444444',
        displayName: 'Forbidden profile', ownerState: 'active' } },
    { ...record, id: '22222222-2222-4222-8222-222222222222', name: 'System agent', systemManaged: true },
    { ...record, id: '33333333-3333-4333-8333-333333333333', name: 'PA', agentKind: 'personal_assistant' },
  ])
  const calls: string[] = []
  let read: () => Promise<unknown> = async () => directory
  const api = { get: async (path: string) => { calls.push(path); return read() } } as ApiClient
  const Menu = () => {
    const visible = useAgentMenu('visible')
    const all = useAgentMenu('all')
    return h('div', null, h('span', { id: 'visible' }, visible?.map(row => row.name).join(', ')),
      h('span', { id: 'all' }, all?.map(row => row.name).join(', ')))
  }
  let root = createRoot(dom.window.document.getElementById('root')!)
  const draw = (client: QueryClient) => root.render(h(QueryClientProvider, { client },
    h(ApiClientProvider, { client: api }, h(Menu))))
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
  const text = (id: string) => dom.window.document.getElementById(id)!.textContent
  try {
    await act(async () => draw(clients[0]!))
    await settle()
    assert.deepEqual(calls, ['/api/agents/directory'], 'both scopes share the single canonical read')
    assert.equal(text('visible'), 'Saved agent')
    assert.equal(text('all'), 'Saved agent, System agent, PA')
    for (const scope of ['visible', 'all'] as const) {
      const saved = clients[0]!.getQueryData(agentKeys.menu(scope))
      assert(saved, `${scope} projection was saved from the actual directory Query`)
      const serialized = JSON.stringify(saved)
      assert(!serialized.includes('Forbidden profile'))
      assert(!serialized.includes('ownerUserId'))
      assert(!serialized.includes('visibility'))
      clients[1]!.setQueryData(agentKeys.menu(scope), saved)
    }
    await act(async () => root.unmount())
    root = createRoot(dom.window.document.getElementById('root')!)
    let refuse!: (reason: Error) => void
    read = () => new Promise((_, reject) => { refuse = reject })
    await act(async () => draw(clients[1]!))
    assert.deepEqual(calls, ['/api/agents/directory', '/api/agents/directory'])
    assert.equal(text('visible'), 'Saved agent', 'saved visible names paint before the held live response')
    assert.equal(text('all'), 'Saved agent, System agent, PA')
    await act(async () => refuse(Object.assign(new Error('Refused'), { status: 403 })))
    await settle()
    assert.equal(text('visible'), '')
    assert.equal(text('all'), '')
    assert.equal(clients[1]!.getQueryData(agentKeys.menu('visible')), undefined)
    assert.equal(clients[1]!.getQueryData(agentKeys.menu('all')), undefined)
  } finally {
    await act(async () => root.unmount())
    for (const client of clients) client.clear()
    dom.window.close()
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
