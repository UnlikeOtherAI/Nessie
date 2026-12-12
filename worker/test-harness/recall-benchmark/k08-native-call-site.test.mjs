import assert from 'node:assert/strict'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'

import { nativePlan } from './k08-evidence-fixture.mjs'
import { getK08CallSite, tagK08InferenceFactory } from './k08-native-call-site.mjs'

test('the same provider payload carries different roles from the actual inference call site', async () => {
  const server = createServer((request, response) => { request.resume(); response.end('synthetic') })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const event = 'undici:request:create'
  const seen = []
  const observe = ({ request }) => {
    if (request.origin === origin) seen.push(getK08CallSite() ?? null)
  }
  subscribe(event, observe)
  try {
    const invoke = async () => {
      await Promise.resolve()
      const response = await fetch(origin, { method: 'POST', body: 'identical fixture wire content' })
      return response.text()
    }
    const rawFactory = () => ({
      marker: 'factory field', runMain: invoke, runUtility: invoke, runWorker: invoke,
      lowCostHelper: { configured: true, run: invoke },
    })
    const create = tagK08InferenceFactory(rawFactory)
    const a = create(null, null, { run: { id: 'run-1', threadId: 'thread-1' }, channel: { id: 'room-1' } })
    const b = create(null, null, { run: { id: 'run-2', threadId: 'thread-2' }, channel: { id: 'room-2' } })
    const incomplete = create(null, null, { run: { id: 'run-3' } })
    assert.equal(a.marker, 'factory field')
    assert.equal(a.lowCostHelper.configured, true)
    const replies = await Promise.all([
      a.runMain(), a.runUtility([], [], { utilityPurpose: 'follow_up_review' }),
      b.runMain(), b.runWorker(), b.lowCostHelper.run(),
      a.runUtility([], [], { utilityPurpose: 'unexpected-role' }), incomplete.runMain(), invoke(),
    ])
    assert.deepEqual(replies, Array(8).fill('synthetic'))
    assert.equal(seen.length, 8)
    assert.equal(seen.filter(row => row === null).length, 1)
    const tags = seen.filter(Boolean)
    assert.equal(new Set(tags.map(tag => tag.ordinal)).size, 7)
    const roles = tags.map(tag => [tag.runId, tag.channelId, tag.threadId, tag.role]).sort()
    assert.deepEqual(roles, [
      ['run-1', 'room-1', 'thread-1', 'completion-review'],
      ['run-1', 'room-1', 'thread-1', 'main'],
      ['run-1', 'room-1', 'thread-1', 'unknown'],
      ['run-2', 'room-2', 'thread-2', 'main'],
      ['run-2', 'room-2', 'thread-2', 'utility'],
      ['run-2', 'room-2', 'thread-2', 'worker'],
      ['run-3', undefined, undefined, 'unknown'],
    ].sort())
  } finally {
    unsubscribe(event, observe)
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('the frozen native plan contains one matching pair and one no-memory control', () => {
  assert.ok(Object.isFrozen(nativePlan.journeys))
  assert.deepEqual(nativePlan.journeys, [
    { history: 'active', control: false }, { history: 'expired', control: false },
    { history: 'active', control: true },
  ])
})
