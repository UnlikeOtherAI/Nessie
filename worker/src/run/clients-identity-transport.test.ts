import assert from 'node:assert/strict'
import test from 'node:test'

import type { CommsContactAgentRequest } from '@nessie/schemas'

import { createClientsIdentityTransport } from './clients-identity-transport.js'

const request = (operation: CommsContactAgentRequest['action']['operation']): CommsContactAgentRequest =>
  ({ action: { operation } } as CommsContactAgentRequest)

test('an uncertain CRM create is never replayed on another replica', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => { calls += 1; throw new TypeError('connection dropped') }) as typeof fetch
  try {
    const execute = createClientsIdentityTransport({
      origins: ['http://replica-one/', 'http://replica-two/'], secret: 'test-only-secret',
    })
    await assert.rejects(execute(request('affiliation_create')), /result is unknown/)
    assert.equal(calls, 1)
  } finally { globalThis.fetch = originalFetch }
})

test('an idempotent assignment can survive one disconnected replica', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls += 1
    assert.equal(init?.redirect, 'error', 'an API replica cannot redirect the worker credential')
    assert.match(String(url), /^http:\/\/replica-(one|two)\/api\/internal\/comms\/contact-identity$/)
    if (calls === 1) throw new TypeError('replica down')
    return new Response(JSON.stringify({ data: { revision: 2 } }), { status: 200 })
  }) as typeof fetch
  try {
    const execute = createClientsIdentityTransport({
      origins: ['http://replica-one/', 'http://replica-two/'], secret: 'test-only-secret',
    })
    assert.deepEqual(await execute(request('assign')), { revision: 2 })
    assert.equal(calls, 2)
  } finally { globalThis.fetch = originalFetch }
})

test('an exact CRM create retries its identical dispatch after response loss with one origin', async () => {
  const originalFetch = globalThis.fetch
  const bodies: string[] = []
  globalThis.fetch = (async (_url, init) => {
    bodies.push(String(init?.body))
    if (bodies.length === 1) throw new TypeError('accepted response lost')
    return new Response(JSON.stringify({ data: { state: 'done', recordId: 'original-record' } }), { status: 200 })
  }) as typeof fetch
  try {
    const execute = createClientsIdentityTransport({ origins: ['http://replica-one/'], secret: 'fixture-secret' })
    const result = await execute({ ...request('client_management'), toolCallId: 'server-dispatched-call',
      action: { operation: 'client_management', management: { tool: 'clients_crm_record_write', input: {
        action: 'create', object: { kind: 'businesses' }, record: { authorityVersion: 'v1', schemaVersion: 's1',
          values: { name: 'Café z fotky' } } } } } })
    assert.deepEqual(result, { state: 'done', recordId: 'original-record' })
    assert.equal(bodies.length, 2)
    assert.equal(bodies[0], bodies[1])
  } finally { globalThis.fetch = originalFetch }
})

test('a management write without an exact create receipt is not retried after disconnection', async () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => { calls += 1; throw new TypeError('response lost') }) as typeof fetch
  try {
    const execute = createClientsIdentityTransport({ origins: ['http://one/', 'http://two/'],
      secret: 'fixture-secret' })
    await assert.rejects(execute({ ...request('client_management'), action: { operation: 'client_management',
      management: { tool: 'clients_outreach_manage', input: { action: 'settings_update',
        patch: { maxRecipientsPerBatch: 25 } } } } }), /result is unknown/)
    assert.equal(calls, 1)
  } finally { globalThis.fetch = originalFetch }
})
