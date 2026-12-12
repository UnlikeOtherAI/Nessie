import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, createApiClient, type ApiClient } from '@nessie/client-core'
import { AgentRecordSchema } from '@nessie/schemas'
import { agentKeys } from '../src/facades/agents/keys'
import { useAgentMenu } from '../src/facades/agents/menu-navigation'
import { reconcileAgentMenus } from '../src/facades/agents/menu-read-reconciliation'
import { createReadQueryCache } from '../src/lib/read-query-cache'
import { projectCachedRead } from '../src/providers/read-cache-policy'
import type { AgentNavigationRecord } from '../src/lib/navigation-read-projections'

const id = (value: number) => `66666666-6666-4666-8666-${String(value).padStart(12, '0')}`
const at = '2026-11-06T00:00:00.000Z'
const record = (name: string, home = 1, extra = {}) => AgentRecordSchema.parse({
  id: id(1), name, role: 'Assistant', status: 'idle', visibility: 'team',
  channelIds: [id(home)], homeChannelId: id(home), todosEnabled: false,
  createdAt: at, updatedAt: at, lastActivityAt: at, ...extra,
})
const system = record('System', 4, { id: id(4), systemManaged: true })
const personal = record('Personal', 5, { id: id(5), agentKind: 'personal_assistant' })
const deleted = record('Removed since snapshot', 6, { id: id(6) })
const deferred = () => {
  let resolve!: (value: unknown) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

for (const first of ['all', 'visible'] as const) for (const outcome of ['success', 'empty', 'transient'] as const) {
  test(`${first} answers first; the other scope ${outcome} reconciles actual saved menu hooks`, async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>')
    const previous = new Map<string, PropertyDescriptor | undefined>()
    for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
      HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
      previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
    }
    const client = new QueryClient({ defaultOptions: { queries: {
      retry: false, gcTime: Infinity, staleTime: Infinity,
    } } })
    client.setQueryData(agentKeys.menu('all'), [record('Saved all'), deleted, system, personal], { updatedAt: 1 })
    client.setQueryData(agentKeys.menu('visible'), [record('Saved visible'), deleted], { updatedAt: 2 })
    const replies = { all: deferred(), visible: deferred() }
    const calls: string[] = []
    const get: ApiClient['get'] = async (path, schema) => {
      assert(path === '/api/v1/agents' || path === '/api/v1/agents?scope=all', path)
      calls.push(path)
      const data = await replies[path.includes('?') ? 'all' : 'visible'].promise
      assert(schema, 'the actual canonical query supplies its response schema')
      const parsed = schema.safeParse(data)
      assert(parsed.success, 'responses satisfy the canonical agent contract')
      return parsed.data
    }
    const api = { ...createApiClient({ baseUrl: 'https://fixture.invalid', token: null }), get }
    const root = createRoot(dom.window.document.getElementById('root')!)
    const Probe = () => {
      const all = useAgentMenu('all')
      const visible = useAgentMenu('visible')
      return h('output', null, JSON.stringify({ all, visible }))
    }
    const read = () => JSON.parse(dom.window.document.querySelector('output')!.textContent!) as {
      all: ReturnType<typeof record>[]; visible: ReturnType<typeof record>[]
    }
    const settle = async (action: () => void) => act(async () => {
      action(); await new Promise((done) => setTimeout(done, 20))
    })
    try {
      await settle(() => root.render(h(QueryClientProvider, { client },
        h(ApiClientProvider, { client: api }, h(Probe)))))
      assert.equal(calls.length, 2, 'observers share the two real canonical reads')
      const early = record('Earlier live', 2)
      await settle(() => replies[first].resolve(first === 'all' ? [early, system, personal] : [early]))
      assert.deepEqual(read().visible.map((row) => [row.id, row.name, row.homeChannelId]),
        [[early.id, early.name, early.homeChannelId]])
      assert(!read().all.some((row) => row.id === deleted.id), 'a live inventory retires missing non-system rows')
      const second = first === 'all' ? 'visible' : 'all'
      const later = record('Later live', 3)
      await settle(() => {
        if (outcome === 'transient') replies[second].reject(Object.assign(new Error('Unavailable'), { status: 503 }))
        else replies[second].resolve(outcome === 'empty' ? [] : second === 'all' ? [later, system, personal] : [later])
      })
      const expected = outcome === 'transient' ? early : later
      assert.deepEqual(read().visible.map((row) => [row.id, row.name, row.homeChannelId]),
        outcome === 'empty' ? [] : [[expected.id, expected.name, expected.homeChannelId]])
      const systemIds = read().all.filter((row) => row.id !== id(1)).map((row) => row.id).sort()
      assert.deepEqual(systemIds, outcome === 'empty' && second === 'all' ? [] : [system.id, personal.id].sort())
      if (outcome === 'success') {
        const firstKey = first === 'all' ? agentKeys.allScopes : agentKeys.all
        replies[first] = deferred()
        let refresh: Promise<void> | undefined
        await settle(() => { refresh = client.refetchQueries({ queryKey: firstKey, exact: true }) })
        await settle(() => replies[first].reject(Object.assign(new Error('Later refresh failed'), { status: 503 })))
        await refresh
        assert.equal(read().visible[0].name, later.name, 'a failed older read cannot replace the newer live result')
        assert.equal(client.getQueryState(agentKeys.menu(first))?.dataUpdatedAt,
          client.getQueryState(firstKey)?.dataUpdatedAt, 'a failed refresh cannot renew an older snapshot timestamp')

        const values = new Map<string, string>()
        const storage = () => ({ getItem: (key: string) => values.get(key) ?? null,
          setItem: (key: string, value: string) => { values.set(key, value) },
          removeItem: (key: string) => { values.delete(key) } })
        const cache = createReadQueryCache({ queryClient: client, storage, project: projectCachedRead })
        cache.activate('same-admitted-person-and-team'); cache.stop()
        const restored = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
        const next = createReadQueryCache({ queryClient: restored, storage, project: projectCachedRead })
        try {
          next.activate('same-admitted-person-and-team')
          const saved = (scope: 'visible' | 'all') => ({
            data: restored.getQueryData<AgentNavigationRecord[]>(agentKeys.menu(scope)), fromLive: false,
            updatedAt: restored.getQueryState(agentKeys.menu(scope))?.dataUpdatedAt ?? 0,
          })
          assert.equal(reconcileAgentMenus(saved('visible'), saved('all')).visible?.[0].homeChannelId,
            later.homeChannelId, 'process-equivalent disk restoration retains the newer successful destination')
        } finally { next.stop(); restored.clear() }
      }
    } finally {
      await act(async () => root.unmount())
      client.clear(); dom.window.close()
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    }
  })
}
