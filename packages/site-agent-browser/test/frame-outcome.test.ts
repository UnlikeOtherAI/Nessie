import assert from 'node:assert/strict'
import test from 'node:test'
import { connectSiteAgentFrame } from '../src/frame-client.js'
import { SITE_AGENT_EMBED_PROTOCOL } from '../src/embed-contract.js'

for (const interruption of ['abort', 'close', 'timeout'] as const) test('dispatched frame action is uncertain on ' + interruption, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const id = crypto.randomUUID(), epoch = crypto.randomUUID(), parent = { postMessage() {} }
  const window = Object.assign(new EventTarget(), { parent, location: { hostname: 'frame.example.test' } })
  const channel = new MessageChannel()
  t.after(() => { channel.port1.close(); channel.port2.close() })
  const ready = connectSiteAgentFrame({ installationId: id, hostOrigin: 'https://host.example.test',
    window: window as unknown as Window })
  window.dispatchEvent(Object.assign(new Event('message'), { origin: 'https://host.example.test', source: parent,
    ports: [channel.port1], data: { protocol: SITE_AGENT_EMBED_PROTOCOL, type: 'connect',
      installationId: id, instanceId: id, channelId: id } }))
  channel.port2.postMessage({ protocol: SITE_AGENT_EMBED_PROTOCOL, type: 'ready', channelId: id,
    instanceId: id, epoch, sequence: 1, routeTemplate: '/', title: 'Host' })
  const frame = await ready
  t.after(() => frame.dispose())
  const controller = new AbortController()
  const result = frame.execute('page_click', { ref: 'r1' }, controller.signal)
  if (interruption === 'abort') controller.abort()
  if (interruption === 'close') frame.dispose()
  if (interruption === 'timeout') t.mock.timers.tick(15_000)
  assert.equal((await result).status, 'outcome_unknown')
  const cancelled = new AbortController(); cancelled.abort()
  assert.equal((await frame.execute('page_click', { ref: 'r1' }, cancelled.signal)).status, 'failed')
})
