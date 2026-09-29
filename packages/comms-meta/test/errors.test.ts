import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createMetaGraphClient } from '../src/client.js'
import { MetaGraphError, type MetaErrorCode } from '../src/errors.js'
import { config, fakeGraph, graphError, json } from './fake-graph.js'

const send = async (reply: Response | Error): Promise<MetaGraphError> => {
  const { fetchImpl } = fakeGraph([reply])
  const client = createMetaGraphClient({ config, fetchImpl })
  try {
    await client.sendText({
      provider: 'facebook', pageId: '101', pageToken: 'page-token', customerId: '6152483720011',
      text: 'Díky, hned se na to podíváme 🙂', humanAgent: false, metadata: 'send-key-1',
    })
  } catch (error) {
    assert.ok(error instanceof MetaGraphError, String(error))
    return error
  }
  throw new Error('the send was expected to fail')
}

const rows: Array<[string, () => Response | Error, MetaErrorCode]> = [
  ['HTTP 401 without a body', () => new Response('nope', { status: 401 }), 'NEEDS_REAUTHORIZATION'],
  ['code 190', () => graphError(400, 190), 'NEEDS_REAUTHORIZATION'],
  ['permission code 10', () => graphError(403, 10), 'NEEDS_REAUTHORIZATION'],
  ['permission code 200', () => graphError(400, 200), 'NEEDS_REAUTHORIZATION'],
  ['permission code 299', () => graphError(400, 299), 'NEEDS_REAUTHORIZATION'],
  ['code 10 with the window subcode', () => graphError(400, 10, 2018278), 'WINDOW_CLOSED'],
  ['code 551', () => graphError(400, 551), 'RECIPIENT_UNAVAILABLE'],
  ['subcode 1545041', () => graphError(400, 100, 1545041), 'RECIPIENT_UNAVAILABLE'],
  ['code 4', () => graphError(400, 4), 'RATE_LIMITED'],
  ['code 17', () => graphError(400, 17), 'RATE_LIMITED'],
  ['code 32', () => graphError(400, 32), 'RATE_LIMITED'],
  ['code 613', () => graphError(400, 613), 'RATE_LIMITED'],
  ['code 80006', () => graphError(400, 80006), 'RATE_LIMITED'],
  ['another well-formed 4xx error', () => graphError(400, 100), 'PROVIDER_REJECTED'],
  ['HTTP 5xx', () => graphError(500, 100), 'DELIVERY_UNKNOWN'],
  ['HTTP 503 without JSON', () => new Response('<html>', { status: 503 }), 'DELIVERY_UNKNOWN'],
  ['code 1', () => graphError(400, 1), 'DELIVERY_UNKNOWN'],
  ['code 2', () => graphError(400, 2), 'DELIVERY_UNKNOWN'],
  ['a 4xx body that is not JSON', () => new Response('<html>', { status: 400 }), 'DELIVERY_UNKNOWN'],
  ['a 2xx body that is not JSON', () => new Response('ok', { status: 200 }), 'DELIVERY_UNKNOWN'],
  ['a timeout', () => new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
    'DELIVERY_UNKNOWN'],
  ['a network failure', () => new TypeError('fetch failed'), 'DELIVERY_UNKNOWN'],
]

for (const [name, reply, code] of rows) {
  test(`a send ending in ${name} is ${code}`, async () => {
    const error = await send(reply())
    assert.equal(error.code, code)
    assert.equal(error.uncertain, code === 'DELIVERY_UNKNOWN')
  })
}

test('the classification keeps the numbers and never Meta’s own words', async () => {
  const first = await send(graphError(400, 10, 2018278, '(#10) This message is sent outside of allowed window.'))
  const second = await send(graphError(400, 10, 2018278, 'Something else entirely, token=page-token'))
  assert.equal(first.message, second.message)
  assert.equal(first.message.includes('allowed window'), false)
  assert.equal(second.message.includes('page-token'), false)
  assert.deepEqual([first.httpStatus, first.graphCode, first.graphSubcode], [400, 10, 2018278])
})

test('a body past 1 MiB is not read to the end and leaves the outcome unknown', async () => {
  const error = await send(new Response(`{"message_id":"${'x'.repeat(1_048_600)}"}`, { status: 200 }))
  assert.equal(error.code, 'DELIVERY_UNKNOWN')
})

test('an answer without the message id leaves the outcome unknown', async () => {
  const error = await send(json({ recipient_id: '6152483720011' }))
  assert.equal(error.code, 'DELIVERY_UNKNOWN')
  assert.equal(error.uncertain, true)
})
