import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

test('system selection opens existing configuration; ordinary quick looks retire on channel or entitlement change',
  async () => {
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
  const { MemoryRouter, useLocation } = await import('react-router-dom')
  const { AgentDirectoryRecordSchema } = await import('@nessie/schemas')
  const { useAgentSelection } = await import('../src/layouts/admin-shell/useAgentSelection')
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context')
  const context = { apiOrigin: dom.window.location.origin, userId: 'fixture-user',
    organizationId: 'fixture-organization', teamId: 'first-independent-team' }
  const at = '2026-10-16T09:00:00.000Z'
  const ordinary = AgentDirectoryRecordSchema.parse({ id: '11111111-1111-4111-8111-111111111111',
    name: 'Ordinary colleague', role: 'Research', visibility: 'team', todosEnabled: false,
    createdAt: at, channelIds: [], status: 'idle', lastActivityAt: at, updatedAt: at, systemManaged: false })
  const system = AgentDirectoryRecordSchema.parse({ id: '11111111-1111-4111-8111-111111111112',
    name: 'Built-in colleague', role: 'Research', visibility: 'team', todosEnabled: false,
    createdAt: at, channelIds: [], systemManaged: true })
  const state: { current?: ReturnType<typeof useAgentSelection>; path?: string } = {}
  const Harness = ({ ordinaryVisible, systemVisible, channel, directoryReady }: {
    ordinaryVisible: boolean; systemVisible: boolean; channel: string; directoryReady: boolean;
  }) => {
    state.current = useAgentSelection(ordinaryVisible ? [ordinary] : [],
      directoryReady ? [...(ordinaryVisible ? [ordinary] : []), ...(systemVisible ? [system] : [])] : [], channel)
    state.path = useLocation().pathname
    return null
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = (ordinaryVisible = true, systemVisible = true, channel = 'channel-one',
    path = '/channels/channel-one', directoryReady = true) =>
    act(async () => root.render(h(MemoryRouter, { key: path, initialEntries: [path] },
      h(Harness, { ordinaryVisible, systemVisible, channel, directoryReady }))))
  try {
    activateTeamContent(context)
    await render(true, true, 'channel-one', '/channels/channel-one', false)
    await act(async () => state.current!.selectAgent(ordinary.id))
    assert.equal(state.current!.selectedAgent, ordinary)
    assert.equal(state.path, '/channels/channel-one', 'ordinary selection does not wait for the all-scope directory')
    await act(async () => state.current!.selectAgent(system.id))
    assert.equal(state.path, '/channels/channel-one', 'an absent system row cannot open configuration')
    assert.equal(state.current!.selectedAgent, ordinary)
    await render()
    assert.equal(state.current!.selectedAgent, ordinary, 'later all-scope data preserves the ordinary quick look')
    await render(true, true, 'channel-two')
    assert.equal(state.current!.selectedAgent, null)
    await act(async () => state.current!.selectAgent(ordinary.id))
    await render(false, true, 'channel-two')
    assert.equal(state.current!.selectedAgent, null, 'revoked directory rows cannot remain selected')
    await act(async () => state.current!.selectAgent(ordinary.id))
    assert.equal(state.current!.selectedAgentId, null, 'an absent row cannot manufacture a doorway')
    await render()
    await act(async () => state.current!.selectAgent(ordinary.id))
    const retiredSelection = state.current!.selectAgent
    await act(async () => { activateTeamContent({ ...context, teamId: 'second-independent-team' }) })
    assert.equal(state.current!.selectedAgentId, null, 'selected team retirement clears a still-loaded quick look')
    await act(async () => retiredSelection(system.id))
    assert.equal(state.path, '/channels/channel-one', 'an old directory callback cannot navigate after retirement')
    await render(false, true, 'channel-two')
    await act(async () => state.current!.selectAgent(system.id))
    assert.equal(state.path, `/admin/agents/${system.id}`)
    assert.equal(state.current!.selectedAgent, null, 'no fabricated full system record enters the quick look')
    await render(false, false, 'channel-two')
    await act(async () => state.current!.selectAgent(system.id))
    assert.equal(state.current!.selectedAgentId, null)
    await render(false, true, 'channel-two', `/admin/agents/${system.id}`)
    assert.equal(state.path, `/admin/agents/${system.id}`, 'direct reload retains the existing canonical route')
    assert.equal(state.current!.selectedAgent, null, 'reload does not recreate a configuration quick-look record')
  } finally {
    await act(async () => root.unmount())
    retireTeamContent()
    if (oldReact) Object.defineProperty(globalThis, 'React', oldReact)
    else Reflect.deleteProperty(globalThis, 'React')
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
