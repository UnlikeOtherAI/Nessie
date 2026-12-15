import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import {
  activateTeamContent, readTeamContentContext, retireTeamContent, type TeamContentIdentity,
} from '../src/lib/team-content-context.js'
import { useAgentAvailability, useAgentModelOptions } from '../src/facades/agents/queries.js'
import { useAgentModelFunding } from '../src/facades/agents/model-funding.js'
import { useLocalInferenceHosts } from '../src/facades/local-inference/hooks.js'

test('private inference never paints retired context or accepts its late reads across any identity boundary', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://fixture.test', pretendToBeVisual: true })
  const values = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true }
  const prior = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    prior.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const pending = new Map<string, Array<{ path: string; resolve: (data: unknown) => void }>>()
  let requestCount = 0
  let retries: Array<() => Promise<unknown>> = []
  const client = { get: (path: string) => new Promise<unknown>(resolve => {
    requestCount++
    const generation = readTeamContentContext().generation
    const requests = pending.get(generation) ?? []
    requests.push({ path, resolve }); pending.set(generation, requests)
  }) } as unknown as ApiClient
  const Probe = () => {
    const catalogue = useAgentModelOptions('global-agent')
    const availability = useAgentAvailability('global-agent')
    const funding = useAgentModelFunding('global-agent')
    const hosts = useLocalInferenceHosts()
    retries = [catalogue.refetch, availability.refetch, funding.refetch, hosts.refetch]
    return React.createElement('p', { id: 'values' }, [catalogue.data?.[0]?.displayName,
      availability.data?.inference?.computerLabel, funding.data?.current?.displayName,
      hosts.data?.hosts[0]?.displayLabel].map(value => value ?? 'pending').join('|'))
  }
  const settle = async () => { await React.act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
    await new Promise(resolve => setTimeout(resolve, 0))
  }) }
  const text = () => dom.window.document.getElementById('values')!.textContent
  const resolve = (generation: string, label: string) => {
    const requests = pending.get(generation)
    assert.equal(requests?.length, 4)
    for (const request of requests!) {
      if (request.path.includes('/availability')) request.resolve({ inference: { computerLabel: label } })
      else if (request.path.includes('/model-funding')) request.resolve({ current: { displayName: label } })
      else if (request.path === '/api/v1/inference/local/hosts') request.resolve({ hosts: [{ displayLabel: label }] })
      else request.resolve([{ displayName: label }])
    }
  }
  let identity: TeamContentIdentity = { apiOrigin: 'https://first.test', userId: 'first-user',
    organizationId: 'first-org', teamId: 'first-team' }
  try {
    activateTeamContent(identity)
    await React.act(async () => { root.render(React.createElement(QueryClientProvider, { client: queryClient },
      React.createElement(ApiClientProvider, { client }, React.createElement(Probe)))) })
    await settle()
    await React.act(async () => { resolve(readTeamContentContext().generation, 'First private choice') })
    await settle()
    assert.equal(text(), Array(4).fill('First private choice').join('|'))

    for (const dimension of ['apiOrigin', 'userId', 'organizationId', 'teamId'] as const) {
      const count = requestCount
      await React.act(async () => { retireTeamContent() })
      await settle()
      assert.equal(text(), 'pending|pending|pending|pending')
      await React.act(async () => { await Promise.all(retries.map(retry => retry())) })
      assert.equal(requestCount, count, 'retired content starts no private read')
      identity = { ...identity, [dimension]: dimension === 'apiOrigin' ? 'https://second.test' : `second-${dimension}` }
      await React.act(async () => { activateTeamContent(identity) })
      await settle()
      assert.equal(text(), 'pending|pending|pending|pending', `${dimension} borrows no placeholder`)
      const lateGeneration = readTeamContentContext().generation
      identity = { ...identity, [dimension]: dimension === 'apiOrigin' ? 'https://third.test' : `third-${dimension}` }
      await React.act(async () => { activateTeamContent(identity) })
      await settle()
      await React.act(async () => { resolve(lateGeneration, 'Retired secret computer') })
      await settle()
      assert.equal(text(), 'pending|pending|pending|pending')
      const lateQueries = queryClient.getQueryCache().getAll().filter(query => query.queryKey.at(-1) === lateGeneration)
      assert.equal(lateQueries.length, 4)
      assert.ok(lateQueries.every(query => query.state.data === undefined), 'late private reads never populate cache')
      await React.act(async () => { resolve(readTeamContentContext().generation, 'Current private choice') })
      await settle()
      assert.equal(text(), Array(4).fill('Current private choice').join('|'))
    }
    await React.act(async () => { retireTeamContent(); activateTeamContent(identity) })
    await settle()
    assert.equal(text(), 'pending|pending|pending|pending', 'reauthentication rereads even the same identity')
  } finally {
    await React.act(async () => { root.unmount() })
    queryClient.clear(); retireTeamContent(); dom.window.close()
    for (const [key, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
