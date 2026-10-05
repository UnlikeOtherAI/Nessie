import assert from 'node:assert/strict'
import test from 'node:test'
import { draftsOnlyRequestRefusal, installRequestFence, type RequestFenceClient } from '../src/request-fence.js'

test('blocked domains use label boundaries; HTTPS is mandatory for documents', () => {
  assert.equal(draftsOnlyRequestRefusal('https://login.xero.com/page', true), 'blocked_site')
  assert.equal(draftsOnlyRequestRefusal('https://xero.com.attacker.example/page', true), null)
  assert.equal(draftsOnlyRequestRefusal('http://shop.example/orders', true), 'blocked_site')
  assert.equal(draftsOnlyRequestRefusal('https://shop.example/orders', true), null)
  assert.equal(draftsOnlyRequestRefusal('https://blocked.example/', true, ['blocked.example']), 'blocked_site')
})

test('payment API and checkout paths are refused even for background requests', () => {
  assert.equal(draftsOnlyRequestRefusal('https://api.stripe.com/v1/charges', false), 'payment_page')
  assert.equal(draftsOnlyRequestRefusal('https://shop.example/checkout', false), 'payment_page')
  assert.equal(draftsOnlyRequestRefusal('https://shop.example/%63heckout', false), 'payment_page')
  assert.equal(draftsOnlyRequestRefusal('https://shop.example/orders/123', false), null)
})

test('Fetch fails agent payment requests and lets human-controlled requests proceed', async () => {
  let listener: Parameters<RequestFenceClient['onProtocolEvent']>[0] | undefined
  let human = false
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const denied: string[] = []
  const client = {
    pageSessionId: () => 'selected-page',
    pageTargetId: () => 'target',
    attachToTarget: async () => 'page',
    onProtocolEvent: (callback: typeof listener) => { listener = callback; return () => undefined },
    call: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return {} },
    close: () => { throw new Error('unexpected close') },
  } as unknown as RequestFenceClient
  await installRequestFence(client, {
    humanControls: async () => human,
    denied: async (reason, host) => { denied.push(`${reason}:${host}`) },
  })
  assert.equal(calls[0]?.method, 'Fetch.enable')
  const request = { method: 'Fetch.requestPaused', sessionId: 'page', params: {
    requestId: 'request', resourceType: 'XHR', request: { url: 'https://shop.example/checkout' },
  } }
  listener!(request)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls.at(-1)?.method, 'Fetch.failRequest')
  assert.deepEqual(denied, ['payment_page:shop.example'])
  human = true
  listener!(request)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls.at(-1)?.method, 'Fetch.continueRequest')
  assert.equal(denied.length, 1)
})

test('a policy read failure rejects the paused request before closing its target', async () => {
  let listener: Parameters<RequestFenceClient['onProtocolEvent']>[0] | undefined
  const calls: string[] = []
  const client = {
    pageTargetId: () => 'target', attachToTarget: async () => 'page',
    onProtocolEvent: (callback: typeof listener) => { listener = callback; return () => undefined },
    call: async (method: string) => { calls.push(method); return {} },
  } as unknown as RequestFenceClient
  await installRequestFence(client, {
    humanControls: async () => { throw new Error('database unavailable') }, denied: async () => undefined,
  })
  listener!({ method: 'Fetch.requestPaused', sessionId: 'page', params: {
    requestId: 'request', resourceType: 'XHR', request: { url: 'https://shop.example/checkout' },
  } })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls.slice(-2), ['Fetch.failRequest', 'Target.closeTarget'])
  assert.equal(calls.includes('Fetch.continueRequest'), false)
})
