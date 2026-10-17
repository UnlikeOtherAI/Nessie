import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

// Local rendered verification only; this file is never part of the CI unit task.
test('the same identity surface renders system configuration without invented operational state', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const React = await import('react')
  const oldReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { configurable: true, writable: true, value: React })
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider, createApiClient } = await import('@nessie/client-core')
  const { createInstance } = await import('i18next')
  const { I18nextProvider } = await import('react-i18next')
  const { AgentRecordSchema } = await import('@nessie/schemas')
  const { AgentIdentityBlock } = await import('../src/components/features/agents/AgentIdentityBlock')
  const { agentKeys } = await import('../src/facades/agents/keys')
  const i18n = createInstance()
  await i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { agents: { identity: {
    status: { idle: 'Idle' }, lastActivity: 'Last active {{date}}',
  } } } } })
  const id = '11111111-1111-4111-8111-111111111111'
  const at = '2026-10-16T09:00:00.000Z'
  const identity = { id, name: 'Built-in colleague', role: 'Research', visibility: 'team',
    todosEnabled: false, createdAt: at, channelIds: [] }
  const system = AgentRecordSchema.parse({ ...identity, systemManaged: true })
  const ordinary = AgentRecordSchema.parse({ ...identity, name: 'Ordinary colleague', systemManaged: false,
    status: 'idle', lastActivityAt: at, updatedAt: at })
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
  } })
  client.setQueryData(agentKeys.status(id), { status: 'idle', since: at })
  const api = createApiClient({ baseUrl: dom.window.location.origin, token: 'synthetic' })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = (agent: typeof system | typeof ordinary) => act(async () => root.render(
    h(I18nextProvider, { i18n }, h(ApiClientProvider, { client: api }, h(QueryClientProvider, { client },
      h(AgentIdentityBlock, { agent, avatar: false, canEditAvatar: false }))))))
  try {
    await render(system)
    assert.ok(dom.window.document.body.textContent?.includes('Built-in colleague'))
    assert.ok(dom.window.document.body.textContent?.includes('Research'))
    assert.ok(!dom.window.document.body.textContent?.includes('Idle'))
    assert.ok(!dom.window.document.body.textContent?.includes('Last active'))
    assert.equal(dom.window.document.querySelectorAll('.rounded-full').length, 0, 'no invented status dot')
    await render(ordinary)
    assert.ok(dom.window.document.body.textContent?.includes('Ordinary colleague'))
    assert.ok(dom.window.document.body.textContent?.includes('Idle'))
    assert.ok(dom.window.document.body.textContent?.includes('Last active'))
  } finally {
    await act(async () => root.unmount())
    client.clear()
    if (oldReact) Object.defineProperty(globalThis, 'React', oldReact)
    else Reflect.deleteProperty(globalThis, 'React')
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
