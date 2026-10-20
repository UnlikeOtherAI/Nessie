import assert from 'node:assert/strict'
import test from 'node:test'
import { reloadPilot } from './pilot.mjs'

const publicId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const response = (method = 'GET', path = '/api/site-agent/pilot') => ({
  url: () => `https://api.example.test${path}`, request: () => ({ method: () => method }),
  status: () => 200, headerValue: async () => null,
  json: async () => ({ data: { enabled: true, canTeach: true, installationPublicId: publicId,
    extra: 'PRIVATE_SENTINEL' } }),
})

test('a fast team control cannot outrun the pilot GET from the same reload', async () => {
  let deliver, match, completed = false
  const order = []
  const page = {
    waitForResponse: (predicate) => {
      order.push('listen'); match = predicate
      return new Promise((resolve) => { deliver = resolve })
    },
    reload: async () => { order.push('reload') },
  }
  const result = reloadPilot(page, async () => { order.push('team') })
    .then((value) => { completed = true; return value })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(order, ['listen', 'reload', 'team'])
  assert.equal(completed, false)
  assert.equal(match(response('OPTIONS')), false)
  assert.equal(match(response('GET', '/api/site-agent/other')), false)
  assert.equal(match(response()), true)
  deliver(response())
  const receipt = await result
  assert.deepEqual(receipt.pilot, { enabled: true, canTeach: true, installationPublicId: publicId })
  assert.equal(JSON.stringify(receipt).includes('PRIVATE_SENTINEL'), false)
})

test('a missing pilot response cannot reuse an earlier admission', async () => {
  const result = await reloadPilot({ waitForResponse: async () => { throw new Error('timeout') },
    reload: async () => {} }, async () => {})
  assert.equal(result, null)
})
