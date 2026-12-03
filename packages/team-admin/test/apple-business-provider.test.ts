import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { applePeer, sendAppleBusinessText } from '../src/apple-business-provider.js'

const account = { businessId: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
  label: 'Demo', host: 'demo.api.infobip.com', apiKey: 'fixture', webhookPassword: 'fixture' }
const peer = 'urn:mbid:Example+/AbC='
test('only the provisioned brand and an opaque customer ID form a reply address', () => {
  assert.equal(applePeer(account.businessId, account.businessId, peer), peer)
  assert.equal(applePeer(account.businessId, peer, account.businessId), peer)
  assert.equal(applePeer(account.businessId, randomUUID(), peer), null)
  assert.equal(applePeer(account.businessId, account.businessId, '+441234567890'), null)
})

test('an Infobip acceptance must match the exact reply; an ambiguous outcome is never retried', async () => {
  const key = randomUUID()
  let calls = 0
  const request: typeof import('@nessie/runtime').safeFetch = async (url, input) => {
    calls++
    assert.equal(url, 'https://demo.api.infobip.com/apple-mfb/1/messages')
    assert.deepEqual(JSON.parse(String(input?.body)).messages, [{ sender: account.businessId,
      destinations: [{ to: peer, messageId: key }], content: { type: 'TEXT', text: 'Hello' } }])
    assert.equal(input?.redirect, 'error')
    return Response.json({ messages: [{ messageId: key, destination: peer, status: { groupName: 'PENDING' } }] })
  }
  assert.equal(await sendAppleBusinessText(account, peer, 'Hello', key, request), 'sent')
  assert.equal(await sendAppleBusinessText(account, '+441234567890', 'Hello', key, request), 'failed')
  assert.equal(calls, 1)
  assert.equal(await sendAppleBusinessText(account, peer, 'Hello', key, async () => { throw new Error('timeout') }), 'delivery_unknown')
  assert.equal(await sendAppleBusinessText(account, peer, 'Hello', key, async () => Response.json({})), 'delivery_unknown')
})
