import assert from 'node:assert/strict'
import test from 'node:test'

import { createSitePageMcp } from '../src/page-mcp.js'
import { WEB_PAGE_TOOL_DESCRIPTORS, SITE_PAGE_MCP_PROTOCOL, type WebPageToolName } from '../src/page-tool-descriptors.js'

test('hosted MCP exposes every native page tool through the original executor', async () => {
  const calls: unknown[] = []
  const lifetime = new AbortController()
  let available = true
  const bridge = createSitePageMcp({ installationId: 'site', origin: 'https://site.example',
    lifetime: lifetime.signal, available: () => available,
    tools: { execute: async (name, args, signal) => {
      assert.equal(signal?.aborted, false)
      calls.push({ name, args }); return { status: 'dispatched', value: name }
    } },
  })
  assert.equal(bridge.describe()?.protocol, SITE_PAGE_MCP_PROTOCOL)
  assert.deepEqual(bridge.describe()?.tools, WEB_PAGE_TOOL_DESCRIPTORS)
  assert.equal(bridge.describe()?.tools.length, 9)
  for (const descriptor of WEB_PAGE_TOOL_DESCRIPTORS) {
    assert.equal((await bridge.call(descriptor.name as WebPageToolName, { ref: 'observed' })).status, 'dispatched')
  }
  assert.equal(calls.length, 9)
  assert.equal((await bridge.call('page_screenshot' as WebPageToolName, {})).status, 'unsupported')
  assert.equal((await bridge.call('Runtime.evaluate' as WebPageToolName, {})).status, 'unsupported')
  assert.equal(calls.length, 9, 'unsupported names never reach the executor')
  available = false
  assert.equal(bridge.describe(), null)
  assert.equal((await bridge.call('page_inspect', {})).status, 'failed')
  available = true
  lifetime.abort()
  assert.equal(bridge.describe(), null)
  assert.equal((await bridge.call('page_click', { ref: 'observed' })).status, 'failed')
  assert.equal(calls.length, 9, 'disposed or unavailable hosts cannot dispatch')
})

test('caller cancellation reaches an in-flight MCP executor and refuses later calls', async () => {
  const caller = new AbortController()
  let received: AbortSignal | undefined
  let calls = 0
  const bridge = createSitePageMcp({ installationId: 'site', origin: 'https://site.example',
    lifetime: new AbortController().signal, available: () => true,
    tools: { execute: async (_name, _args, signal) => {
      calls++; received = signal
      caller.abort()
      return { status: signal?.aborted ? 'failed' : 'dispatched' }
    } },
  })
  assert.equal((await bridge.call('page_click', { ref: 'one' }, caller.signal)).status, 'failed')
  assert.equal(received?.aborted, true)
  assert.deepEqual(await bridge.call('page_click', { ref: 'two' }, caller.signal),
    { status: 'failed', error: 'cancelled' })
  assert.equal(calls, 1)
})
